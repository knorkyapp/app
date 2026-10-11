//! `get_time_totals`: tracked time between two local dates, grouped. An
//! entry counts on the local day it started, as in the app's reports.
//! Expected values are this test's own constants and clock readings.

mod common;

use chrono::{DateTime, Duration, Utc};
use common::mcp::{seed_catalog, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::{json, Value};

const MINUTE_MS: i64 = 60_000;
const BERLIN: &str = "Europe/Berlin";

/// A UTC instant as the apps write it, `YYYY-MM-DDTHH:MM:SS.mmmZ`.
fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn at(s: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(s)
        .expect("an RFC 3339 timestamp")
        .with_timezone(&Utc)
}

/// A finished entry on `task` started at `start`, lasting `minutes`.
fn finished(op: i64, id: &str, task: &str, start: &str, minutes: i64) -> Value {
    let end = iso(at(start) + Duration::minutes(minutes));
    put(
        op,
        "time_entries",
        id,
        json!({"task_id": task, "note": "", "start_time": start, "end_time": end,
               "duration_ms": minutes * MINUTE_MS, "created_at": start, "updated_at": end,
               "deleted_at": null, "owner_device_id": null, "heartbeat_at": null}),
    )
}

/// Uploads one finished entry per `(task, start, minutes)`; their ids.
async fn add_entries(h: &McpHarness, c: &Catalog, entries: &[(&str, &str, i64)]) -> Vec<String> {
    let ids: Vec<String> = entries.iter().map(|_| new_id("entry")).collect();
    let ops: Vec<Value> = entries
        .iter()
        .zip(&ids)
        .enumerate()
        .map(|(i, ((task, start, m), id))| finished(i as i64 + 1, id, task, start, *m))
        .collect();
    h.inner.upload_ok(&c.device, Value::Array(ops)).await;
    ids
}

/// A new project `name` (no client) with one task `title`: (project, task).
async fn add_project(h: &McpHarness, c: &Catalog, name: &str, title: &str) -> (String, String) {
    let (project, task) = (new_id("project"), new_id("task"));
    let t = "2026-10-01T08:00:00.000Z";
    let ws = &c.device.workspace;
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "projects", &project, json!({"workspace_id": ws, "name": name, "color": "#000", "created_at": t, "updated_at": t})),
                put(2, "tasks", &task, json!({"project_id": project, "title": title, "created_at": t, "updated_at": t})),
            ]),
        )
        .await;
    (project, task)
}

/// A new task `title` in the catalog's "Website".
async fn add_task(h: &McpHarness, c: &Catalog, title: &str) -> String {
    let id = new_id("task");
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "tasks",
                &id,
                json!({"project_id": c.website, "title": title, "created_at": t, "updated_at": t})
            )]),
        )
        .await;
    id
}

async fn totals(h: &McpHarness, user: &str, args: Value) -> Value {
    let answer = h.call(&h.token(user), "get_time_totals", args).await;
    assert!(!answer.is_error, "{}", answer.text);
    answer.json
}

/// The group with `key` as `(minutes, hm)`, or `None`.
fn group(answer: &Value, key: &str) -> Option<(i64, String)> {
    answer["groups"]
        .as_array()
        .expect("groups")
        .iter()
        .find(|g| g["key"] == key)
        .map(|g| {
            (
                g["minutes"].as_i64().expect("minutes"),
                g["hm"].as_str().expect("hm").to_string(),
            )
        })
}

fn keys(answer: &Value) -> Vec<String> {
    answer["groups"]
        .as_array()
        .expect("groups")
        .iter()
        .map(|g| g["key"].as_str().unwrap_or("").to_string())
        .collect()
}

#[tokio::test]
async fn totals_group_by_task_project_client_and_day() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let (other, b) = add_project(&h, &c, "Other", "Task B").await;
    let a = c.open.clone();
    add_entries(
        &h,
        &c,
        &[
            (&a, "2026-10-05T08:00:00.000Z", 30),
            (&b, "2026-10-05T09:00:00.000Z", 15),
            (&a, "2026-10-06T08:00:00.000Z", 60),
        ],
    )
    .await;
    let range = |group_by: &str| json!({"from_date": "2026-10-05", "to_date": "2026-10-06", "timezone": BERLIN, "group_by": group_by});

    let by_project = totals(&h, &user, range("project")).await;
    assert_eq!(by_project["total_minutes"], 105);
    assert_eq!(by_project["total_hm"], "1:45");
    assert_eq!(by_project["group_by"], "project");
    assert_eq!(by_project["from_date"], "2026-10-05");
    assert_eq!(by_project["to_date"], "2026-10-06");
    assert_eq!(by_project["timezone"], BERLIN);
    assert_eq!(group(&by_project, &c.website), Some((90, "1:30".into())));
    assert_eq!(group(&by_project, &other), Some((15, "0:15".into())));
    // sorted by label: "Other" before "Website"
    assert_eq!(keys(&by_project), vec![other.clone(), c.website.clone()]);
    let labels: Vec<&Value> = by_project["groups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| &g["label"])
        .collect();
    assert_eq!(labels, vec!["Other", "Website"]);

    let by_task = totals(&h, &user, range("task")).await;
    assert_eq!(group(&by_task, &a), Some((90, "1:30".into())));
    assert_eq!(group(&by_task, &b), Some((15, "0:15".into())));
    assert_eq!(by_task["total_minutes"], 105);

    let by_client = totals(&h, &user, range("client")).await;
    assert_eq!(group(&by_client, &c.client), Some((90, "1:30".into())));
    assert_eq!(
        by_client["groups"].as_array().unwrap().len(),
        2,
        "{by_client}"
    );
    assert_eq!(by_client["total_minutes"], 105);

    let by_day = totals(&h, &user, range("day")).await;
    assert_eq!(keys(&by_day), vec!["2026-10-05", "2026-10-06"]);
    assert_eq!(group(&by_day, "2026-10-05"), Some((45, "0:45".into())));
    assert_eq!(group(&by_day, "2026-10-06"), Some((60, "1:00".into())));

    // project is the default grouping
    let default = totals(
        &h,
        &user,
        json!({"from_date": "2026-10-05", "to_date": "2026-10-06", "timezone": BERLIN}),
    )
    .await;
    assert_eq!(default["group_by"], "project");
    assert_eq!(default["groups"], by_project["groups"]);
}

#[tokio::test]
async fn an_entry_counts_on_the_local_day_it_started() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    // 00:30 on 10-06 in Berlin, still 22:30 on 10-05 in UTC
    add_entries(&h, &c, &[(&c.open, "2026-10-05T22:30:00.000Z", 20)]).await;
    let day = |d: &str, tz: &str| json!({"from_date": d, "to_date": d, "timezone": tz, "group_by": "day"});

    let berlin_6 = totals(&h, &user, day("2026-10-06", BERLIN)).await;
    assert_eq!(berlin_6["total_minutes"], 20);
    assert_eq!(keys(&berlin_6), vec!["2026-10-06"]);
    let berlin_5 = totals(&h, &user, day("2026-10-05", BERLIN)).await;
    assert_eq!(berlin_5["total_minutes"], 0);
    assert_eq!(berlin_5["groups"], json!([]));

    let utc_5 = totals(&h, &user, day("2026-10-05", "UTC")).await;
    assert_eq!(utc_5["total_minutes"], 20);
    assert_eq!(keys(&utc_5), vec!["2026-10-05"]);
    let utc_6 = totals(&h, &user, day("2026-10-06", "UTC")).await;
    assert_eq!(utc_6["total_minutes"], 0);
}

#[tokio::test]
async fn a_dst_day_has_its_real_bounds() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    // 23:30 CET on 10-25, the 25-hour day the clocks go back
    add_entries(&h, &c, &[(&c.open, "2026-10-25T22:30:00.000Z", 10)]).await;
    let day =
        |d: &str| json!({"from_date": d, "to_date": d, "timezone": BERLIN, "group_by": "day"});

    let on_25 = totals(&h, &user, day("2026-10-25")).await;
    assert_eq!(on_25["total_minutes"], 10);
    assert_eq!(keys(&on_25), vec!["2026-10-25"]);
    let on_26 = totals(&h, &user, day("2026-10-26")).await;
    assert_eq!(on_26["total_minutes"], 0);
}

#[tokio::test]
async fn running_entries_count_their_credit_so_far() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let now = Utc::now();
    let (start, beat) = (now - Duration::hours(1), now - Duration::seconds(60));
    h.inner
        .upload_ok(
            &c.device,
            json!([put(1, "time_entries", &new_id("entry"), json!({
                "task_id": c.open, "note": "", "start_time": iso(start), "end_time": null,
                "duration_ms": 10 * MINUTE_MS, "created_at": iso(start), "updated_at": iso(beat),
                "deleted_at": null, "owner_device_id": c.device.device_id, "heartbeat_at": iso(beat)}))]),
        )
        .await;
    let today = Utc::now().date_naive();
    let from = start.date_naive();

    let answer = totals(
        &h,
        &user,
        json!({"from_date": from.to_string(), "to_date": today.to_string(), "timezone": "UTC"}),
    )
    .await;

    // 10 banked + 1 since the heartbeat at full speed (it runs alone)
    let total = answer["total_minutes"].as_i64().unwrap();
    assert!((11..=12).contains(&total), "{answer}");
    assert_eq!(group(&answer, &c.website).map(|g| g.0), Some(total));
}

#[tokio::test]
async fn running_entries_share_the_clock_with_every_running_entry_of_the_user() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let other = add_task(&h, &c, "Other").await;
    let now = Utc::now();
    let beat = now - Duration::minutes(20);
    // One running entry inside the range, one started long before it: both
    // run, so each earns at half speed. Only the first counts.
    let running = |op: i64, task: &str, start: DateTime<Utc>| {
        put(
            op,
            "time_entries",
            &new_id("entry"),
            json!({
            "task_id": task, "note": "", "start_time": iso(start), "end_time": null,
            "duration_ms": 0, "created_at": iso(start), "updated_at": iso(beat),
            "deleted_at": null, "owner_device_id": c.device.device_id, "heartbeat_at": iso(beat)}),
        )
    };
    h.inner
        .upload_ok(
            &c.device,
            json!([
                running(1, &c.open, now - Duration::minutes(30)),
                running(2, &other, now - Duration::days(30)),
            ]),
        )
        .await;
    let today = Utc::now().date_naive();
    let from = (now - Duration::minutes(30)).date_naive();

    let answer = totals(
        &h,
        &user,
        json!({"from_date": from.to_string(), "to_date": today.to_string(), "timezone": "UTC", "group_by": "task"}),
    )
    .await;

    // 20 minutes since the heartbeat, shared by two: 10
    assert_eq!(keys(&answer), vec![c.open.clone()], "{answer}");
    let total = answer["total_minutes"].as_i64().unwrap();
    assert!((10..=11).contains(&total), "{answer}");
}

#[tokio::test]
async fn entries_of_deleted_tasks_and_deleted_entries_do_not_count() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let doomed = add_task(&h, &c, "Doomed").await;
    let (doomed_project, in_doomed) = add_project(&h, &c, "Doomed project", "In it").await;
    let ids = add_entries(
        &h,
        &c,
        &[
            (&c.open, "2026-10-05T08:00:00.000Z", 30),
            (&doomed, "2026-10-05T09:00:00.000Z", 7),
            (&in_doomed, "2026-10-05T10:00:00.000Z", 11),
            (&c.open, "2026-10-05T11:00:00.000Z", 13),
            (&c.in_old, "2026-10-05T12:00:00.000Z", 5),
        ],
    )
    .await;
    // Straight in Postgres, leaving the entries live: the totals must check
    // each parent rather than lean on the delete cascade.
    let t = "2026-10-07T08:00:00.000Z";
    for (sql, id) in [
        ("UPDATE tasks SET deleted_at = $2 WHERE id = $1", &doomed),
        (
            "UPDATE projects SET deleted_at = $2 WHERE id = $1",
            &doomed_project,
        ),
        (
            "UPDATE time_entries SET deleted_at = $2 WHERE id = $1",
            &ids[3],
        ),
    ] {
        sqlx::query(sql)
            .bind(id)
            .bind(t)
            .execute(&h.inner.pool)
            .await
            .expect("deleting a row in place");
    }

    let answer = totals(
        &h,
        &user,
        json!({"from_date": "2026-10-05", "to_date": "2026-10-05", "timezone": BERLIN, "group_by": "task"}),
    )
    .await;

    // the open task's live entry and the archived project's task count
    assert_eq!(answer["total_minutes"], 35, "{answer}");
    assert_eq!(group(&answer, &c.open).map(|g| g.0), Some(30));
    assert_eq!(group(&answer, &c.in_old).map(|g| g.0), Some(5));
    assert_eq!(answer["groups"].as_array().unwrap().len(), 2, "{answer}");
}

#[tokio::test]
async fn filters_by_project_and_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let second = add_task(&h, &c, "Second").await;
    let (other, b) = add_project(&h, &c, "Other", "Task B").await;
    add_entries(
        &h,
        &c,
        &[
            (&c.open, "2026-10-05T08:00:00.000Z", 30),
            (&second, "2026-10-05T09:00:00.000Z", 20),
            (&b, "2026-10-05T10:00:00.000Z", 15),
        ],
    )
    .await;
    let base = json!({"from_date": "2026-10-05", "to_date": "2026-10-05", "timezone": BERLIN, "group_by": "task"});
    let with = |field: &str, id: &str| {
        let mut args = base.clone();
        args[field] = json!(id);
        args
    };

    let website = totals(&h, &user, with("project_id", &c.website)).await;
    assert_eq!(website["total_minutes"], 50);
    assert_eq!(keys(&website).len(), 2);
    let in_other = totals(&h, &user, with("project_id", &other)).await;
    assert_eq!(in_other["total_minutes"], 15);
    let one = totals(&h, &user, with("task_id", &second)).await;
    assert_eq!(one["total_minutes"], 20);
    assert_eq!(keys(&one), vec![second.clone()]);

    let unknown = h
        .call(
            &h.token(&user),
            "get_time_totals",
            with("project_id", "no-such-project"),
        )
        .await;
    assert!(unknown.is_error, "{}", unknown.text);
    assert!(unknown.text.contains("project"), "{}", unknown.text);
    let unknown = h
        .call(
            &h.token(&user),
            "get_time_totals",
            with("task_id", "no-such-task"),
        )
        .await;
    assert!(unknown.is_error, "{}", unknown.text);
    assert!(unknown.text.contains("task"), "{}", unknown.text);
}

#[tokio::test]
async fn bad_input_is_refused_in_words() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let token = h.token(&user);
    let ok = json!({"from_date": "2026-10-05", "to_date": "2026-10-06", "timezone": BERLIN});
    let cases = [
        ("timezone", "Mars/Olympus", "timezone"),
        ("from_date", "2026-13-01", "from_date"),
        ("from_date", "5.10.2026", "from_date"),
        ("to_date", "2026-10-5", "to_date"),
        ("to_date", "2026-10-04", "to_date"),
        ("to_date", "2027-10-06", "366"),
        ("group_by", "week", "group_by"),
    ];
    for (field, value, named) in cases {
        let mut args = ok.clone();
        args[field] = json!(value);
        let answer = h.call(&token, "get_time_totals", args).await;
        assert!(answer.is_error, "{field}={value}: {}", answer.text);
        assert!(
            answer.text.contains(named) && answer.text.ends_with('.'),
            "{field}={value}: {}",
            answer.text
        );
    }
    // a full leap year is allowed: 366 days inclusive
    let mut args = ok.clone();
    args["from_date"] = json!("2028-01-01");
    args["to_date"] = json!("2028-12-31");
    assert!(!h.call(&token, "get_time_totals", args).await.is_error);
}

#[tokio::test]
async fn another_users_time_is_never_counted() {
    let h = McpHarness::start().await;
    let (me, them) = (unique_user_id("mcp"), unique_user_id("mcp"));
    let mine = seed_catalog(&h, &me).await;
    let theirs = seed_catalog(&h, &them).await;
    add_entries(&h, &mine, &[(&mine.open, "2026-10-05T08:00:00.000Z", 30)]).await;
    add_entries(
        &h,
        &theirs,
        &[(&theirs.open, "2026-10-05T09:00:00.000Z", 45)],
    )
    .await;
    let range = json!({"from_date": "2026-10-05", "to_date": "2026-10-05", "timezone": BERLIN, "group_by": "task"});

    let answer = totals(&h, &me, range.clone()).await;
    assert_eq!(answer["total_minutes"], 30);
    assert_eq!(keys(&answer), vec![mine.open.clone()]);

    let mut args = range.clone();
    args["project_id"] = json!(theirs.website);
    let refused = h.call(&h.token(&me), "get_time_totals", args).await;
    assert!(refused.is_error, "{}", refused.text);
    let mut args = range;
    args["task_id"] = json!(theirs.open);
    let refused = h.call(&h.token(&me), "get_time_totals", args).await;
    assert!(refused.is_error, "{}", refused.text);
}
