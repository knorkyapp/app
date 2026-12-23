//! `record_agent_work`: a coding agent's add-on reports the totals so far of
//! one session on a task and day. One row per agent, day, task and session;
//! a report sent twice, or an older one arriving late, never lowers or
//! doubles a total. Agent work is never the person's working time.

mod common;

use common::mcp::{seed_catalog, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::new_id;
use serde_json::{json, Value};

const DAY: &str = "2026-10-30";
const STARTED: &str = "2026-10-30T09:00:00.000Z";
const LAST: &str = "2026-10-30T09:30:00.000Z";

/// A full report of `session` on `task` (none: no task) for `day`.
fn report(session: &str, day: &str, task: Option<&str>) -> Value {
    json!({
        "agent": "claude-code", "session_id": session, "day": day,
        "task_id": task, "model": "claude-opus-4-5",
        "started_at": STARTED, "last_at": LAST,
        "work_ms": 600_000, "turns": 4,
        "input_tokens": 1000, "output_tokens": 2000,
        "cache_read_tokens": 3000, "cache_write_tokens": 400,
    })
}

/// The id the server derives for a report.
fn row_id(agent: &str, day: &str, task: Option<&str>, session: &str) -> String {
    format!("aw:{agent}:{day}:{}:{session}", task.unwrap_or("-"))
}

/// The stored row, without the server's own columns.
async fn row(h: &McpHarness, id: &str) -> Option<Value> {
    sqlx::query_scalar(
        "SELECT to_jsonb(a) - 'server_updated_at' - 'user_id' FROM agent_work a WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&h.inner.pool)
    .await
    .expect("reading agent work back")
}

/// How many agent-work rows `user` has.
async fn count(h: &McpHarness, user: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM agent_work WHERE user_id = $1")
        .bind(user)
        .fetch_one(&h.inner.pool)
        .await
        .expect("counting agent work")
}

async fn record(h: &McpHarness, user: &str, args: Value) -> Value {
    let answer = h.call(&h.token(user), "record_agent_work", args).await;
    assert!(!answer.is_error, "{}", answer.text);
    answer.json
}

async fn setup(label: &str) -> (McpHarness, String, Catalog) {
    let h = McpHarness::start().await;
    let user = unique_user_id(label);
    let c = seed_catalog(&h, &user).await;
    (h, user, c)
}

#[tokio::test]
async fn a_report_creates_the_row_with_exactly_the_sent_totals() {
    let (h, user, c) = setup("aw-create").await;
    let session = new_id("session");
    let answer = record(&h, &user, report(&session, DAY, Some(&c.open))).await;

    let id = row_id("claude-code", DAY, Some(&c.open), &session);
    assert_eq!(
        answer,
        json!({"id": id, "work_ms": 600_000, "turns": 4}),
        "{answer}"
    );
    let row = row(&h, &id).await.expect("the row");
    let expected = json!({
        "agent": "claude-code", "session_id": session, "day": DAY,
        "task_id": c.open, "project_id": c.website, "model": "claude-opus-4-5",
        "started_at": STARTED, "last_at": LAST, "work_ms": 600_000, "turns": 4,
        "input_tokens": 1000, "output_tokens": 2000,
        "cache_read_tokens": 3000, "cache_write_tokens": 400, "deleted_at": null,
    });
    for (key, value) in expected.as_object().unwrap() {
        assert_eq!(&row[key], value, "{key} in {row}");
    }
    assert!(row["created_at"].is_string() && row["updated_at"].is_string());

    let logged: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sync_change_log
         WHERE user_id = $1 AND table_name = 'agent_work' AND row_id = $2
           AND device_id = 'ai-assistant'",
    )
    .bind(&user)
    .bind(&id)
    .fetch_one(&h.inner.pool)
    .await
    .unwrap();
    assert_eq!(logged, 1, "the write goes through the change log");
}

#[tokio::test]
async fn a_repeated_or_older_report_never_lowers_or_doubles_a_total() {
    let (h, user, c) = setup("aw-monotone").await;
    let session = new_id("session");
    let first = report(&session, DAY, Some(&c.open));
    record(&h, &user, first.clone()).await;
    record(&h, &user, first.clone()).await;

    let id = row_id("claude-code", DAY, Some(&c.open), &session);
    let row1 = row(&h, &id).await.expect("the row");
    assert_eq!(row1["work_ms"], 600_000);
    assert_eq!(row1["turns"], 4);
    assert_eq!(row1["output_tokens"], 2000);

    let mut late = first.clone();
    late["work_ms"] = json!(1000);
    late["turns"] = json!(1);
    late["output_tokens"] = json!(5000);
    late["started_at"] = json!("2026-10-30T08:00:00.000Z");
    late["last_at"] = json!("2026-10-30T09:10:00.000Z");
    late["model"] = json!("");
    let answer = record(&h, &user, late).await;
    assert_eq!(answer["work_ms"], 600_000, "{answer}");
    assert_eq!(answer["turns"], 4, "{answer}");

    let row2 = row(&h, &id).await.expect("the row");
    assert_eq!(row2["work_ms"], 600_000, "work_ms stays");
    assert_eq!(row2["turns"], 4, "turns stays");
    assert_eq!(row2["output_tokens"], 5000, "output_tokens rises");
    assert_eq!(row2["input_tokens"], 1000);
    assert_eq!(
        row2["started_at"], "2026-10-30T08:00:00.000Z",
        "the earlier"
    );
    assert_eq!(row2["last_at"], LAST, "the later");
    assert_eq!(row2["model"], "claude-opus-4-5", "an empty model keeps it");
    assert_eq!(count(&h, &user).await, 1);
}

#[tokio::test]
async fn a_working_report_marks_the_row_until_the_turns_last_one() {
    let (h, user, c) = setup("aw-working").await;
    let session = new_id("session");
    let id = row_id("claude-code", DAY, Some(&c.open), &session);

    // the turn runs: nothing counted yet
    let mut beat = report(&session, DAY, Some(&c.open));
    beat["work_ms"] = json!(0);
    beat["turns"] = json!(0);
    beat["last_at"] = json!("2026-10-30T09:10:00.000Z");
    beat["working"] = json!(true);
    record(&h, &user, beat.clone()).await;
    let until = row(&h, &id).await.expect("the row")["working_until"].clone();
    let until = chrono::DateTime::parse_from_rfc3339(until.as_str().expect("a time")).unwrap();
    let ahead = until.signed_duration_since(chrono::Utc::now());
    assert!(
        (8..=10).contains(&ahead.num_minutes()),
        "about ten minutes ahead of the server's clock, not of the report's: {ahead}"
    );

    // its end clears the mark
    record(&h, &user, report(&session, DAY, Some(&c.open))).await;
    let ended = row(&h, &id).await.expect("the row");
    assert_eq!(ended["working_until"], Value::Null);
    assert_eq!(ended["turns"], 4);

    // a report of the running turn that arrives after its end changes nothing
    record(&h, &user, beat).await;
    assert_eq!(
        row(&h, &id).await.expect("the row")["working_until"],
        Value::Null
    );
}

#[tokio::test]
async fn two_days_or_two_tasks_of_one_session_are_two_rows() {
    let (h, user, c) = setup("aw-rows").await;
    let session = new_id("session");
    record(&h, &user, report(&session, DAY, Some(&c.open))).await;
    record(&h, &user, report(&session, "2026-10-31", Some(&c.open))).await;
    record(&h, &user, report(&session, DAY, Some(&c.done))).await;
    record(&h, &user, report(&session, DAY, None)).await;
    assert_eq!(count(&h, &user).await, 4);

    let no_task = row(&h, &row_id("claude-code", DAY, None, &session))
        .await
        .expect("the row without a task");
    assert_eq!(no_task["task_id"], Value::Null);
    assert_eq!(no_task["project_id"], Value::Null);
}

#[tokio::test]
async fn a_tasks_project_wins_over_the_given_one() {
    let (h, user, c) = setup("aw-project").await;
    let session = new_id("session");
    let mut args = report(&session, DAY, Some(&c.open));
    args["project_id"] = json!(c.archived);
    record(&h, &user, args).await;
    let stored = row(&h, &row_id("claude-code", DAY, Some(&c.open), &session))
        .await
        .expect("the row");
    assert_eq!(stored["project_id"], json!(c.website));

    let mut project_only = report(&session, DAY, None);
    project_only["project_id"] = json!(c.archived);
    record(&h, &user, project_only).await;
    let stored = row(&h, &row_id("claude-code", DAY, None, &session))
        .await
        .expect("the row");
    assert_eq!(stored["project_id"], json!(c.archived));
}

#[tokio::test]
async fn bad_reports_are_refused_and_write_nothing() {
    let (h, user, c) = setup("aw-refused").await;
    let other = unique_user_id("aw-other");
    let theirs = seed_catalog(&h, &other).await;
    let session = new_id("session");
    let token = h.token(&user);

    let mut bad = vec![
        report(&session, DAY, Some(&theirs.open)),
        report(&session, "2026-02-30", Some(&c.open)),
        report(&session, DAY, Some(&new_id("no-such-task"))),
    ];
    let mut deleted_project = report(&session, DAY, None);
    deleted_project["project_id"] = json!(c.gone);
    bad.push(deleted_project);
    let mut theirs_project = report(&session, DAY, None);
    theirs_project["project_id"] = json!(theirs.website);
    bad.push(theirs_project);
    for (field, value) in [
        ("agent", json!("Claude Code")),
        ("agent", json!("")),
        ("session_id", json!("")),
        ("session_id", json!("x".repeat(201))),
        ("work_ms", json!(86_400_001)),
        ("work_ms", json!(-1)),
        ("input_tokens", json!(-1)),
        ("turns", json!(-1)),
        ("started_at", json!("yesterday")),
    ] {
        let mut args = report(&session, DAY, Some(&c.open));
        args[field] = value;
        bad.push(args);
    }
    for args in bad {
        let answer = h.call(&token, "record_agent_work", args.clone()).await;
        assert!(answer.is_error, "{args} was accepted: {}", answer.text);
    }
    assert_eq!(count(&h, &user).await, 0);
    assert_eq!(count(&h, &other).await, 0);
}

#[tokio::test]
async fn agent_work_is_not_the_persons_working_time() {
    let (h, user, c) = setup("aw-totals").await;
    let token = h.token(&user);
    let args = json!({"from_date": DAY, "to_date": DAY, "timezone": "Europe/Berlin",
                      "group_by": "task"});
    let before = h.call(&token, "get_time_totals", args.clone()).await;
    assert!(!before.is_error, "{}", before.text);

    let mut two_hours = report(&new_id("session"), DAY, Some(&c.open));
    two_hours["work_ms"] = json!(2 * 60 * 60 * 1000);
    record(&h, &user, two_hours).await;

    let after = h.call(&token, "get_time_totals", args).await;
    assert!(!after.is_error, "{}", after.text);
    assert_eq!(after.json, before.json);
    assert_eq!(after.json["total_minutes"], 0, "{}", after.text);
}
