//! `add_time_entry`, `update_time_entry` and `delete_time_entry`: the rows
//! they write are the rows the app's manual entry, edit and delete write,
//! and they warn, as the answer, about overlaps and invoiced months.

mod common;

use chrono::{Duration, Utc};
use common::mcp::{seed_catalog, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::{json, Value};

const TZ: &str = "Europe/Berlin";

fn iso(t: chrono::DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A finished entry on `task` from `start` to `end` (UTC stamps).
async fn finished(h: &McpHarness, c: &Catalog, task: &str, start: &str, end: &str) -> String {
    let id = new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "time_entries",
                &id,
                json!({
                    "task_id": task, "start_time": start, "end_time": end,
                    "duration_ms": 1_800_000, "note": "orig",
                    "created_at": end, "updated_at": end
                })
            )]),
        )
        .await;
    id
}

#[tokio::test]
async fn add_time_entry_writes_a_finished_entry_in_the_users_zone() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "add_time_entry",
            json!({"task_id": c.open, "start": "2026-10-05T09:00", "duration_minutes": 120,
                   "note": "Forgot this", "timezone": TZ}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let id = answer.json["entry"]["entry_id"].as_str().unwrap();
    assert_eq!(
        answer.json["entry"]["started_at"],
        "2026-10-05T09:00:00+02:00"
    );
    assert_eq!(
        answer.json["entry"]["ended_at"],
        "2026-10-05T11:00:00+02:00"
    );
    assert_eq!(answer.json["entry"]["hm"], "2:00");
    assert_eq!(answer.json["warnings"], json!({}));
    let row = h.inner.row("time_entries", id).await.unwrap();
    assert_eq!(row["start_time"], "2026-10-05T07:00:00.000Z");
    assert_eq!(row["end_time"], "2026-10-05T09:00:00.000Z");
    assert_eq!(row["duration_ms"], 7_200_000);
    assert_eq!(row["note"], "Forgot this");
    assert_eq!(row["owner_device_id"], Value::Null);
    assert_eq!(row["heartbeat_at"], Value::Null);
    assert_eq!(row["created_at"], row["updated_at"]);
}

#[tokio::test]
async fn add_time_entry_refuses_the_future_a_backward_span_and_both_or_no_end() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let token = h.token(&user);
    let c = seed_catalog(&h, &user).await;
    let soon = iso(Utc::now() + Duration::minutes(5));
    let cases = [
        (json!({"start": iso(Utc::now() - Duration::minutes(5)), "end": soon}),
         "An entry cannot end in the future; start a timer for work going on now."),
        (json!({"start": "2026-10-05T11:00", "end": "2026-10-05T09:00"}),
         "The end must be after the start."),
        (json!({"start": "2026-10-05T09:00"}), "Give either end or duration_minutes."),
        (json!({"start": "2026-10-05T09:00", "end": "2026-10-05T10:00", "duration_minutes": 60}),
         "Give either end or duration_minutes."),
        (json!({"start": "monday 9am", "duration_minutes": 60}),
         "start must be a time such as 2026-10-10T09:00 (in your time zone) or 2026-10-10T07:00:00Z, and must exist on the clock."),
    ];
    for (mut args, sentence) in cases {
        args["task_id"] = json!(c.open);
        args["timezone"] = json!(TZ);
        let answer = h.call(&token, "add_time_entry", args).await;
        assert!(answer.is_error, "{sentence}");
        assert_eq!(answer.text, sentence);
    }
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM time_entries WHERE user_id = $1")
        .bind(&user)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
}

#[tokio::test]
async fn add_time_entry_warns_about_an_overlap_and_an_invoiced_month() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let old = finished(
        &h,
        &c,
        &c.done,
        "2026-09-10T07:30:00.000Z",
        "2026-09-10T08:30:00.000Z",
    )
    .await;
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "invoice_exports",
                &new_id("export"),
                json!({
                    "client_id": c.client, "month": "2026-09", "provider": "lexware",
                    "external_id": "inv-1", "total_cents": 10000, "currency": "EUR",
                    "created_at": t, "updated_at": t
                })
            )]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "add_time_entry",
            json!({"task_id": c.open, "start": "2026-09-10T10:00", "end": "2026-09-10T11:00",
                   "timezone": TZ}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(
        answer.json["warnings"],
        json!({
            "overlaps": [{"entry_id": old, "task": "Old invoice",
                          "started_at": "2026-09-10T09:30:00+02:00",
                          "ended_at": "2026-09-10T10:30:00+02:00"}],
            "invoiced_months": [{"month": "2026-09", "client": "Acme"}],
        })
    );
}

#[tokio::test]
async fn update_time_entry_shortens_an_entry_and_moves_it_to_another_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let id = finished(
        &h,
        &c,
        &c.open,
        "2026-10-05T07:00:00.000Z",
        "2026-10-05T09:00:00.000Z",
    )
    .await;

    let answer = h
        .call(
            &h.token(&user),
            "update_time_entry",
            json!({"entry_id": id, "duration_minutes": 90, "task_id": c.done, "timezone": TZ}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["changed"], true);
    let row = h.inner.row("time_entries", &id).await.unwrap();
    assert_eq!(row["task_id"], c.done);
    assert_eq!(row["start_time"], "2026-10-05T07:00:00.000Z");
    assert_eq!(row["end_time"], "2026-10-05T08:30:00.000Z");
    assert_eq!(row["duration_ms"], 5_400_000);
    assert_eq!(row["note"], "orig");
}

#[tokio::test]
async fn a_note_only_change_keeps_the_credited_time() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let id = finished(
        &h,
        &c,
        &c.open,
        "2026-10-05T07:00:00.000Z",
        "2026-10-05T09:00:00.000Z",
    )
    .await;
    let token = h.token(&user);

    let answer = h
        .call(
            &token,
            "update_time_entry",
            json!({"entry_id": id, "note": "Reviewed", "timezone": TZ}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let row = h.inner.row("time_entries", &id).await.unwrap();
    assert_eq!(row["note"], "Reviewed");
    // credited at a shared speed while two ran: the span is not the credit
    assert_eq!(row["duration_ms"], 1_800_000);

    let again = h
        .call(
            &token,
            "update_time_entry",
            json!({"entry_id": id, "note": "Reviewed", "timezone": TZ}),
        )
        .await;
    assert_eq!(again.json["changed"], false);
}

#[tokio::test]
async fn a_running_entry_is_neither_corrected_nor_deleted() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let token = h.token(&user);
    let c = seed_catalog(&h, &user).await;
    let started = h
        .call(&token, "start_timer", json!({"task_id": c.open}))
        .await;
    assert!(!started.is_error, "{}", started.text);
    let id: String = sqlx::query_scalar("SELECT id FROM time_entries WHERE user_id = $1")
        .bind(&user)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();

    let edit = h
        .call(
            &token,
            "update_time_entry",
            json!({"entry_id": id, "note": "x", "timezone": TZ}),
        )
        .await;
    let gone = h
        .call(
            &token,
            "delete_time_entry",
            json!({"entry_id": id, "timezone": TZ}),
        )
        .await;

    for answer in [edit, gone] {
        assert!(answer.is_error);
        assert_eq!(
            answer.text,
            "That entry is still running; stop its timer first (stop_timer), then correct it."
        );
    }
    let row = h.inner.row("time_entries", &id).await.unwrap();
    assert_eq!(row["deleted_at"], Value::Null);
    assert_eq!(row["note"], "");
}

#[tokio::test]
async fn delete_time_entry_soft_deletes_it() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let id = finished(
        &h,
        &c,
        &c.open,
        "2026-10-05T07:00:00.000Z",
        "2026-10-05T09:00:00.000Z",
    )
    .await;
    let token = h.token(&user);

    let answer = h
        .call(
            &token,
            "delete_time_entry",
            json!({"entry_id": id, "timezone": TZ}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["deleted"]["deleted"], true);
    let row = h.inner.row("time_entries", &id).await.unwrap();
    assert_eq!(row["deleted_at"], row["updated_at"]);
    assert!(row["deleted_at"].is_string());

    let twice = h
        .call(
            &token,
            "delete_time_entry",
            json!({"entry_id": id, "timezone": TZ}),
        )
        .await;
    assert!(twice.is_error);
    assert_eq!(twice.text, "No time entry with that id in your account.");
}

#[tokio::test]
async fn another_users_entry_is_not_found() {
    let h = McpHarness::start().await;
    let (owner, other) = (unique_user_id("mcp"), unique_user_id("mcp"));
    let c = seed_catalog(&h, &owner).await;
    let id = finished(
        &h,
        &c,
        &c.open,
        "2026-10-05T07:00:00.000Z",
        "2026-10-05T09:00:00.000Z",
    )
    .await;
    let theirs = seed_catalog(&h, &other).await;
    let token = h.token(&other);

    let edit = h
        .call(
            &token,
            "update_time_entry",
            json!({"entry_id": id, "note": "mine", "timezone": TZ}),
        )
        .await;
    let gone = h
        .call(
            &token,
            "delete_time_entry",
            json!({"entry_id": id, "timezone": TZ}),
        )
        .await;
    let add = h
        .call(
            &token,
            "add_time_entry",
            json!({"task_id": c.open, "start": "2026-10-05T09:00", "duration_minutes": 30, "timezone": TZ}),
        )
        .await;

    assert_eq!(edit.text, "No time entry with that id in your account.");
    assert_eq!(gone.text, "No time entry with that id in your account.");
    assert_eq!(add.text, "No task with that id in your account.");
    let row = h.inner.row("time_entries", &id).await.unwrap();
    assert_eq!(row["note"], "orig");
    assert_eq!(row["deleted_at"], Value::Null);
    let _ = theirs;
}
