//! Helpers for the banker tests: a timer started through MCP, its entry
//! rewound to a known heartbeat, and the instant format, written here
//! independently of the code under test.

use chrono::{DateTime, SubsecRound, Utc};
use serde_json::{json, Value};

use super::mcp::McpHarness;

/// A UTC instant as the apps write it, `YYYY-MM-DDTHH:MM:SS.mmmZ`.
pub fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A `now` to pass to the banker: the current instant to the millisecond,
/// so stamps written from it are exact.
pub fn fixed_now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(3)
}

/// Starts `task` through MCP's `start_timer` (keeping other timers running)
/// and returns the id of the entry the assistant owns.
pub async fn mcp_start(h: &McpHarness, user: &str, task: &str) -> String {
    let answer = h
        .call(
            &h.token(user),
            "start_timer",
            json!({"task_id": task, "keep_others_running": true}),
        )
        .await;
    assert!(!answer.is_error, "start_timer: {}", answer.text);
    sqlx::query_scalar(
        "SELECT id FROM time_entries
         WHERE task_id = $1 AND owner_device_id = 'ai-assistant'
           AND end_time IS NULL AND deleted_at IS NULL",
    )
    .bind(task)
    .fetch_one(&h.inner.pool)
    .await
    .expect("the assistant's running entry")
}

/// Rewrites `entry`'s banked state straight in Postgres, as if it had last
/// been banked `duration_ms` at `heartbeat_at`.
pub async fn set_banked(h: &McpHarness, entry: &str, duration_ms: i64, heartbeat_at: &str) {
    sqlx::query("UPDATE time_entries SET duration_ms = $2, heartbeat_at = $3 WHERE id = $1")
        .bind(entry)
        .bind(duration_ms)
        .bind(heartbeat_at)
        .execute(&h.inner.pool)
        .await
        .expect("rewinding the entry's heartbeat");
}

/// The row of a time entry, which must exist.
pub async fn entry(h: &McpHarness, id: &str) -> Value {
    h.inner
        .row("time_entries", id)
        .await
        .expect("the time entry exists")
}

/// Hands the running entry or break `id` of `table` to the API's
/// pseudo-device, as if a REST call had started it.
pub async fn hand_to_api(h: &McpHarness, table: &str, id: &str) {
    let sql = match table {
        "time_entries" => "UPDATE time_entries SET owner_device_id = 'api' WHERE id = $1",
        "breaks" => "UPDATE breaks SET owner_device_id = 'api' WHERE id = $1",
        other => panic!("{other} has no owning device"),
    };
    sqlx::query(sql)
        .bind(id)
        .execute(&h.inner.pool)
        .await
        .expect("handing the row to the API");
}
