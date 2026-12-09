//! The list tools: `list_clients`, `list_projects`, `list_tasks`, over rows
//! seeded through the real upload path.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, patch, put};
use serde_json::{json, Value};

/// The `field` of every row of a list answer.
fn field(rows: &Value, field: &str) -> Vec<String> {
    rows.as_array()
        .unwrap_or_else(|| panic!("a list answer, got {rows}"))
        .iter()
        .map(|row| row[field].as_str().unwrap_or("?").to_string())
        .collect()
}

fn names(rows: &Value) -> Vec<String> {
    field(rows, "name")
}

fn titles(rows: &Value) -> Vec<String> {
    field(rows, "title")
}

#[tokio::test]
async fn list_clients_shows_only_the_callers_clients() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;

    let answer = h.call(&h.token(&a), "list_clients", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    let ids = field(&answer.json, "id");
    assert_eq!(ids.iter().filter(|id| **id == mine.client).count(), 1);
    assert!(!ids.contains(&theirs.client));
    assert_eq!(
        answer.json[0],
        json!({"id": mine.client, "name": "Acme", "archived": false})
    );
}

#[tokio::test]
async fn archived_projects_show_only_when_asked() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let default = h.call(&token, "list_projects", json!({})).await;
    let all = h
        .call(&token, "list_projects", json!({"include_archived": true}))
        .await;

    // The device's fixture project ("Fixture") is in every list too.
    assert_eq!(names(&default.json), ["Fixture", "Website"]);
    assert_eq!(names(&all.json), ["Fixture", "Old", "Website"]);
    let website = &default.json[1];
    assert_eq!(
        *website,
        json!({"id": c.website, "name": "Website", "client_id": c.client,
               "client": "Acme", "archived": false})
    );
}

#[tokio::test]
async fn list_projects_filters_by_client() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let token = h.token(&a);

    let own = h
        .call(
            &token,
            "list_projects",
            json!({"client_id": mine.client, "include_archived": true}),
        )
        .await;
    let other = h
        .call(&token, "list_projects", json!({"client_id": theirs.client}))
        .await;

    assert_eq!(names(&own.json), ["Old", "Website"]);
    assert_eq!(other.json, json!([]));
}

#[tokio::test]
async fn list_tasks_defaults_to_open_tasks() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h.call(&h.token(&user), "list_tasks", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    let titles = titles(&answer.json);
    assert!(titles.contains(&"Write invoice".to_string()), "{titles:?}");
    assert!(!titles.contains(&"Old invoice".to_string()));
    assert!(!titles.contains(&"Deleted".to_string()));
    let row = answer
        .json
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == json!(c.open))
        .unwrap();
    assert_eq!(
        *row,
        json!({"id": c.open, "number": 1, "title": "Write invoice", "task_type": "timed", "due_date": null, "project_id": c.website,
               "project": "Website", "client": "Acme", "done": false,
               "parent_id": null, "running": false, "estimate_minutes": null,
               "tracked_minutes": 0, "tracked_seconds": 0, "tracked_hm": "0:00", "links": [], "tags": []})
    );
}

#[tokio::test]
async fn list_tasks_shows_the_estimate_and_all_time_tracked() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let t = "2026-10-01T08:00:00.000Z";
    let entry = |op: i64, start: &str, end: &str, ms: i64| {
        put(
            op,
            "time_entries",
            &new_id("entry"),
            json!({"task_id": c.open, "note": "", "start_time": start, "end_time": end,
                   "duration_ms": ms, "created_at": start, "updated_at": end,
                   "deleted_at": null, "owner_device_id": null, "heartbeat_at": null}),
        )
    };
    let gone = new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([
                patch(
                    1,
                    "tasks",
                    &c.open,
                    json!({"estimate_minutes": 240, "updated_at": t})
                ),
                entry(
                    2,
                    "2026-09-01T08:00:00.000Z",
                    "2026-09-01T10:00:00.000Z",
                    7_200_000
                ),
                entry(
                    3,
                    "2026-10-02T08:00:00.000Z",
                    "2026-10-02T08:30:00.000Z",
                    1_800_000
                ),
                put(
                    4,
                    "time_entries",
                    &gone,
                    json!({"task_id": c.open, "note": "", "start_time": t, "end_time": t,
                           "duration_ms": 3_600_000, "created_at": t, "updated_at": t,
                           "deleted_at": t, "owner_device_id": null, "heartbeat_at": null})
                ),
            ]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "list_tasks",
            json!({"search": "Write invoice"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let row = &answer.json[0];
    assert_eq!(row["estimate_minutes"], 240);
    assert_eq!(
        row["tracked_minutes"], 150,
        "a deleted entry does not count"
    );
    assert_eq!(row["tracked_hm"], "2:30");
    assert_eq!(
        row["tracked_seconds"], 9000,
        "to the second, for a live total"
    );
}

#[tokio::test]
async fn list_tasks_filters_by_status_project_and_search() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let done = h
        .call(&token, "list_tasks", json!({"status": "done"}))
        .await;
    let all = h
        .call(
            &token,
            "list_tasks",
            json!({"status": "all", "project_id": c.website}),
        )
        .await;
    let search = h
        .call(&token, "list_tasks", json!({"search": "WRITE"}))
        .await;
    let gone = h
        .call(&token, "list_tasks", json!({"project_id": c.gone}))
        .await;
    let bad = h
        .call(&token, "list_tasks", json!({"status": "later"}))
        .await;

    assert_eq!(titles(&done.json), ["Old invoice"]);
    let mut both = titles(&all.json);
    both.sort();
    assert_eq!(both, ["Old invoice", "Write invoice"]);
    assert_eq!(titles(&search.json), ["Write invoice"]);
    assert_eq!(gone.json, json!([]));
    assert!(bad.is_error);
    assert_eq!(bad.text, "status must be open, done or all.");
}

#[tokio::test]
async fn list_tasks_search_takes_percent_and_underscore_literally() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let percent = h.call(&token, "list_tasks", json!({"search": "%"})).await;
    let underscore = h.call(&token, "list_tasks", json!({"search": "_"})).await;

    assert_eq!(percent.json, json!([]));
    assert_eq!(underscore.json, json!([]));
}

#[tokio::test]
async fn list_tasks_says_which_task_is_running() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let t = "2026-10-01T09:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(
                    1,
                    "time_entries",
                    &new_id("entry"),
                    json!({
                        "task_id": c.open, "start_time": t, "end_time": null,
                        "created_at": t, "updated_at": t,
                        "owner_device_id": c.device.device_id, "heartbeat_at": t
                    })
                ),
                // A stopped entry and a deleted running one make no task running.
                put(
                    2,
                    "time_entries",
                    &new_id("entry"),
                    json!({
                        "task_id": c.done, "start_time": t, "end_time": t,
                        "created_at": t, "updated_at": t
                    })
                ),
                put(
                    3,
                    "time_entries",
                    &new_id("entry"),
                    json!({
                        "task_id": c.in_old, "start_time": t, "end_time": null,
                        "created_at": t, "updated_at": t, "deleted_at": t,
                        "owner_device_id": c.device.device_id, "heartbeat_at": t
                    })
                )
            ]),
        )
        .await;

    let answer = h
        .call(&h.token(&user), "list_tasks", json!({"status": "all"}))
        .await;

    for row in answer.json.as_array().unwrap() {
        let expected = row["id"] == json!(c.open);
        assert_eq!(row["running"], json!(expected), "{row}");
    }
}

#[tokio::test]
async fn tasks_of_a_deleted_project_never_show_and_tasks_of_an_archived_one_do() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let all = h.call(&token, "list_tasks", json!({"status": "all"})).await;
    let gone = h
        .call(
            &token,
            "list_tasks",
            json!({"status": "all", "project_id": c.gone}),
        )
        .await;
    let old = h
        .call(&token, "list_tasks", json!({"project_id": c.archived}))
        .await;

    let ids = field(&all.json, "id");
    assert!(!ids.contains(&c.in_gone), "{ids:?}");
    assert!(ids.contains(&c.in_old));
    assert_eq!(gone.json, json!([]));
    assert_eq!(field(&old.json, "id"), vec![c.in_old.clone()]);
    assert_eq!(titles(&old.json), ["In old"]);
}

#[tokio::test]
async fn list_tasks_caps_the_limit() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    seed_catalog(&h, &user).await;
    let token = h.token(&user);

    for limit in [0, 1000] {
        let answer = h.call(&token, "list_tasks", json!({"limit": limit})).await;
        assert!(answer.is_error, "limit {limit}: {}", answer.text);
        assert!(answer.text.contains("1–200"), "{}", answer.text);
    }
    let one = h
        .call(&token, "list_tasks", json!({"status": "all", "limit": 1}))
        .await;
    assert_eq!(one.json.as_array().map(Vec::len), Some(1));
}
