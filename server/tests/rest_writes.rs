//! The REST writes run the MCP tools' operations through the API's own
//! pseudo-device, `api`: the change log names it, and running timers say
//! `started_by: "api"`. Ids in the path, the rest in a JSON body (or none).

mod common;

use chrono::Utc;
use common::mcp::{breaks_on, seed_catalog, Catalog};
use common::rest::{Answer, RestHarness};
use common::{set_capabilities, unique_user_id};
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};

const ZONE: &str = "Europe/Berlin";

struct Api {
    h: RestHarness,
    user: String,
    key: String,
    c: Catalog,
}

impl Api {
    async fn start() -> Api {
        let h = RestHarness::start().await;
        let user = unique_user_id("rest-writes");
        let c = seed_catalog(&h.mcp, &user).await;
        breaks_on(&h.mcp, &c).await;
        let key = h.key(&user).await;
        Api { h, user, key, c }
    }

    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> Answer {
        self.h.send(&self.key, method, path, body.as_ref()).await
    }

    async fn ok(&self, method: Method, path: &str, body: Option<Value>) -> Value {
        let answer = self.call(method.clone(), path, body).await;
        assert_eq!(
            answer.status,
            StatusCode::OK,
            "{method} {path}: {}",
            answer.json
        );
        answer.json
    }

    /// The server pseudo-devices this user's change-log rows name.
    async fn server_devices(&self) -> Vec<String> {
        sqlx::query_scalar(
            "SELECT DISTINCT device_id FROM sync_change_log \
             WHERE user_id = $1 AND device_id IN ('api', 'ai-assistant') ORDER BY 1",
        )
        .bind(&self.user)
        .fetch_all(self.h.pool())
        .await
        .unwrap()
    }
}

#[tokio::test]
async fn tasks_are_created_renamed_and_marked_done() {
    let a = Api::start().await;

    let created = a
        .ok(
            Method::POST,
            "/api/v1/tasks",
            Some(json!({"project_id": a.c.website, "title": "From a script"})),
        )
        .await;
    let id = created["task"]["id"]
        .as_str()
        .expect("the new task's id")
        .to_string();
    let listed = a.ok(Method::GET, "/api/v1/tasks?search=script", None).await;
    assert_eq!(listed[0]["id"], id, "{listed}");

    let patched = a
        .ok(
            Method::PATCH,
            &format!("/api/v1/tasks/{id}"),
            Some(json!({"title": "Renamed by a script", "done": true})),
        )
        .await;

    assert_eq!(patched["task"]["title"], "Renamed by a script", "{patched}");
    assert_eq!(patched["task"]["done"], true, "{patched}");
    assert_eq!(a.server_devices().await, ["api"]);
}

#[tokio::test]
async fn patch_with_neither_title_nor_done_is_400() {
    let a = Api::start().await;

    let answer = a
        .call(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", a.c.open),
            Some(json!({})),
        )
        .await;

    assert_eq!(answer.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        answer.json["error"],
        "give title, done, due_date, notes or several"
    );
}

#[tokio::test]
async fn a_timer_started_through_rest_reads_started_by_api_and_stops() {
    let a = Api::start().await;

    a.ok(
        Method::POST,
        "/api/v1/timers",
        Some(json!({"task_id": a.c.open})),
    )
    .await;
    let running = a.ok(Method::GET, "/api/v1/timers", None).await;
    assert_eq!(running["running"][0]["started_by"], "api", "{running}");
    let stopped = a
        .ok(
            Method::POST,
            &format!("/api/v1/timers/{}/stop", a.c.open),
            Some(json!({"note": "done for now"})),
        )
        .await;

    assert_eq!(stopped["stopped"][0]["task_id"], a.c.open, "{stopped}");
    let note: String = sqlx::query_scalar(
        "SELECT note FROM time_entries WHERE task_id = $1 AND end_time IS NOT NULL",
    )
    .bind(&a.c.open)
    .fetch_one(a.h.pool())
    .await
    .unwrap();
    assert_eq!(note, "done for now");
    assert_eq!(a.server_devices().await, ["api"]);
}

#[tokio::test]
async fn a_post_without_a_body_means_no_arguments() {
    let a = Api::start().await;
    a.ok(
        Method::POST,
        "/api/v1/timers",
        Some(json!({"task_id": a.c.open})),
    )
    .await;

    let all = a.call(Method::POST, "/api/v1/timers/stop", None).await;
    assert_eq!(all.status, StatusCode::OK, "{}", all.json);
    assert_eq!(all.json["stopped"][0]["task_id"], a.c.open, "{}", all.json);
    let pause = a.call(Method::POST, "/api/v1/break", None).await;
    assert_eq!(pause.status, StatusCode::OK, "{}", pause.json);
}

#[tokio::test]
async fn a_break_is_refused_while_breaks_are_off() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-writes");
    seed_catalog(&h.mcp, &user).await;
    let key = h.key(&user).await;

    let answer = h.send(&key, Method::POST, "/api/v1/break", None).await;

    assert_ne!(answer.status, StatusCode::OK, "{}", answer.json);
    assert!(
        answer.json.to_string().contains("Breaks are off"),
        "{}",
        answer.json
    );
}

#[tokio::test]
async fn a_break_the_api_started_resumes_its_timers() {
    let a = Api::start().await;
    a.ok(
        Method::POST,
        "/api/v1/timers",
        Some(json!({"task_id": a.c.open})),
    )
    .await;

    a.ok(
        Method::POST,
        "/api/v1/break",
        Some(json!({"note": "lunch"})),
    )
    .await;
    let ended = a.ok(Method::DELETE, "/api/v1/break", None).await;

    assert_eq!(ended["ended"], true, "{ended}");
    assert_eq!(ended["resumed"][0]["task_id"], a.c.open, "{ended}");
    let running = a.ok(Method::GET, "/api/v1/timers", None).await;
    assert_eq!(running["running"][0]["started_by"], "api", "{running}");
}

#[tokio::test]
async fn ending_a_break_without_resuming() {
    let a = Api::start().await;
    a.ok(
        Method::POST,
        "/api/v1/timers",
        Some(json!({"task_id": a.c.open})),
    )
    .await;
    a.ok(Method::POST, "/api/v1/break", None).await;

    let ended = a
        .ok(Method::DELETE, "/api/v1/break?resume=false", None)
        .await;

    assert_eq!(ended["resumed"], json!([]), "{ended}");
}

#[tokio::test]
async fn entries_are_added_corrected_and_deleted() {
    let a = Api::start().await;
    let start = (Utc::now() - chrono::Duration::hours(3))
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string();

    let added = a
        .ok(
            Method::POST,
            "/api/v1/entries",
            Some(json!({"task_id": a.c.open, "start": start, "duration_minutes": 30, "timezone": ZONE})),
        )
        .await;
    let id = added["entry"]["entry_id"]
        .as_str()
        .expect("the entry's id")
        .to_string();
    let corrected = a
        .ok(
            Method::PATCH,
            &format!("/api/v1/entries/{id}"),
            Some(json!({"duration_minutes": 45, "note": "fixed", "timezone": ZONE})),
        )
        .await;
    assert_eq!(corrected["entry"]["minutes"], 45, "{corrected}");
    let deleted = a
        .ok(
            Method::DELETE,
            &format!("/api/v1/entries/{id}?timezone={ZONE}"),
            None,
        )
        .await;

    assert_eq!(deleted["deleted"]["entry_id"], id, "{deleted}");
    assert_eq!(a.server_devices().await, ["api"]);
}

#[tokio::test]
async fn a_task_is_deleted_and_then_not_found() {
    let a = Api::start().await;
    let path = format!("/api/v1/tasks/{}", a.c.done);

    let typo = a
        .call(Method::DELETE, &format!("{path}?forse=true"), None)
        .await;
    assert_eq!(typo.status, StatusCode::BAD_REQUEST, "{}", typo.json);
    let deleted = a.ok(Method::DELETE, &path, None).await;
    assert_eq!(deleted["deleted"]["id"], a.c.done.as_str(), "{deleted}");
    assert_eq!(deleted["deleted"]["title"], "Old invoice", "{deleted}");
    let again = a.call(Method::DELETE, &path, None).await;
    assert_eq!(again.status, StatusCode::NOT_FOUND, "{}", again.json);
    assert_eq!(a.server_devices().await, ["api"]);
}

#[tokio::test]
async fn a_due_date_is_set_kept_when_left_out_and_cleared_with_null() {
    let a = Api::start().await;
    let path = format!("/api/v1/tasks/{}", a.c.open);

    let set = a
        .ok(
            Method::PATCH,
            &path,
            Some(json!({"due_date": "2026-11-14"})),
        )
        .await;
    assert_eq!(set["task"]["due_date"], "2026-11-14", "{set}");
    a.ok(Method::PATCH, &path, Some(json!({"title": "Renamed"})))
        .await;
    assert_eq!(
        a.h.mcp.inner.row("tasks", &a.c.open).await.unwrap()["due_date"],
        "2026-11-14",
        "a patch without due_date keeps it"
    );
    let bad = a
        .call(Method::PATCH, &path, Some(json!({"due_date": "tomorrow"})))
        .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", bad.json);
    a.ok(Method::PATCH, &path, Some(json!({"due_date": null})))
        .await;
    assert_eq!(
        a.h.mcp.inner.row("tasks", &a.c.open).await.unwrap()["due_date"],
        Value::Null
    );
}

/// A script that reuses a write's answer sees "no date" as `null`, the
/// same shape `GET /tasks` has, never a missing field; and each answer is
/// the task as it is after every change in the body.
#[tokio::test]
async fn every_task_write_answers_with_the_due_date_and_done_null_when_unset() {
    let a = Api::start().await;

    let created = a
        .ok(
            Method::POST,
            "/api/v1/tasks",
            Some(json!({"project_id": a.c.website, "title": "No date"})),
        )
        .await;
    let task = &created["task"];
    assert_eq!(task.get("due_date"), Some(&Value::Null), "{created}");
    assert_eq!(task["done"], false, "{created}");

    let path = format!("/api/v1/tasks/{}", task["id"].as_str().unwrap());
    let renamed = a
        .ok(Method::PATCH, &path, Some(json!({"title": "Renamed"})))
        .await;
    assert_eq!(
        renamed["task"].get("due_date"),
        Some(&Value::Null),
        "{renamed}"
    );
    assert_eq!(renamed["task"]["done"], false, "{renamed}");

    let both = a
        .ok(
            Method::PATCH,
            &path,
            Some(json!({"done": true, "title": "Both"})),
        )
        .await;
    assert_eq!(both["task"]["title"], "Both", "{both}");
    assert_eq!(both["task"]["done"], true, "{both}");
    assert_eq!(both["task"].get("due_date"), Some(&Value::Null), "{both}");

    let dated = a
        .ok(
            Method::PATCH,
            &path,
            Some(json!({"due_date": "2026-11-20"})),
        )
        .await;
    assert_eq!(dated["task"]["done"], true, "{dated}");
    assert_eq!(dated["task"]["title"], "Both", "{dated}");

    let reopened = a
        .ok(Method::PATCH, &path, Some(json!({"done": false})))
        .await;
    assert_eq!(reopened["task"]["due_date"], "2026-11-20", "{reopened}");
}

#[tokio::test]
async fn a_working_day_is_set() {
    let a = Api::start().await;

    let answer = a
        .ok(
            Method::PUT,
            "/api/v1/working-days/2026-12-24",
            Some(json!({"working": false})),
        )
        .await;

    assert_eq!(answer["date"], "2026-12-24", "{answer}");
    assert_eq!(answer["working"], false, "{answer}");
    assert_eq!(a.server_devices().await, ["api"]);
}

#[tokio::test]
async fn another_users_ids_are_404() {
    let a = Api::start().await;
    let stranger = a.h.key(&unique_user_id("rest-writes-other")).await;
    let call = |method: Method, path: String, body: Value| {
        let h = &a.h;
        let key = stranger.clone();
        async move { h.send(&key, method, &path, Some(&body)).await }
    };

    let task = &a.c.open;
    for answer in [
        call(
            Method::POST,
            "/api/v1/tasks".into(),
            json!({"project_id": a.c.website, "title": "x"}),
        )
        .await,
        call(
            Method::PATCH,
            format!("/api/v1/tasks/{task}"),
            json!({"title": "x"}),
        )
        .await,
        call(
            Method::POST,
            "/api/v1/timers".into(),
            json!({"task_id": task}),
        )
        .await,
        call(
            Method::POST,
            format!("/api/v1/timers/{task}/stop"),
            json!({}),
        )
        .await,
    ] {
        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{}", answer.json);
        assert!(
            answer.json["error"].as_str().unwrap().starts_with("No "),
            "{}",
            answer.json
        );
    }
}

#[tokio::test]
async fn a_body_that_contradicts_the_path_is_400() {
    let a = Api::start().await;

    let answer = a
        .call(
            Method::POST,
            &format!("/api/v1/timers/{}/stop", a.c.open),
            Some(json!({"task_id": "another"})),
        )
        .await;

    assert_eq!(answer.status, StatusCode::BAD_REQUEST, "{}", answer.json);
}

#[tokio::test]
async fn a_plan_limit_is_402() {
    let a = Api::start().await;
    set_capabilities(
        a.h.pool(),
        &a.user,
        json!({"version": 1, "label": "Tiny",
               "limits": {"workspaces": null, "clients": null, "projects": null, "tasks": 1},
               "features": ["api"]}),
    )
    .await;

    let answer = a
        .call(
            Method::POST,
            "/api/v1/tasks",
            Some(json!({"project_id": a.c.website, "title": "Over the limit"})),
        )
        .await;

    assert_eq!(
        answer.status,
        StatusCode::PAYMENT_REQUIRED,
        "{}",
        answer.json
    );
    assert_eq!(
        answer.json["error"],
        "The change was not saved: needs a paid plan."
    );
}

#[tokio::test]
async fn a_coding_agents_report_is_recorded_through_the_api() {
    let a = Api::start().await;
    let session = common::upload::new_id("session");
    let body = json!({
        "agent": "codex", "session_id": session, "day": "2026-10-30",
        "task_id": a.c.open, "model": "gpt-5",
        "started_at": "2026-10-30T09:00:00.000Z", "last_at": "2026-10-30T09:30:00.000Z",
        "work_ms": 60_000, "turns": 2, "input_tokens": 10, "output_tokens": 20,
        "cache_read_tokens": 0, "cache_write_tokens": 0,
    });

    let answer = a.ok(Method::POST, "/api/v1/agent-work", Some(body)).await;

    let id = format!("aw:codex:2026-10-30:{}:{session}", a.c.open);
    assert_eq!(answer, json!({"id": id, "work_ms": 60_000, "turns": 2}));
    let stored: Option<i64> =
        sqlx::query_scalar("SELECT output_tokens FROM agent_work WHERE id = $1 AND user_id = $2")
            .bind(&id)
            .bind(&a.user)
            .fetch_optional(a.h.pool())
            .await
            .unwrap();
    assert_eq!(stored, Some(20));
    assert_eq!(a.server_devices().await, vec!["api".to_string()]);
}

#[tokio::test]
async fn a_task_s_notes_are_read_and_replaced() {
    let a = Api::start().await;
    let path = format!("/api/v1/tasks/{}", a.c.open);

    let patched = a
        .ok(
            Method::PATCH,
            &path,
            Some(json!({"notes": "Send it by Friday."})),
        )
        .await;
    assert_eq!(patched["task"]["notes"], "Send it by Friday.", "{patched}");

    let read = a.ok(Method::GET, &path, None).await;
    assert_eq!(read["task"]["notes"], "Send it by Friday.", "{read}");
    assert_eq!(read["task"]["title"], "Write invoice", "{read}");

    let missing = a
        .call(Method::GET, "/api/v1/tasks/no-such-task", None)
        .await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND, "{}", missing.json);
    assert_eq!(a.server_devices().await, vec!["api".to_string()]);
}

#[tokio::test]
async fn tags_are_listed_created_and_put_on_tasks() {
    let a = Api::start().await;

    let workspaces = a.ok(Method::GET, "/api/v1/workspaces", None).await;
    assert_eq!(workspaces.as_array().unwrap().len(), 1, "{workspaces}");
    let made = a
        .ok(
            Method::POST,
            "/api/v1/tags",
            Some(json!({"name": "Waiting", "color": "#1F9D57"})),
        )
        .await;
    let tag = made["tag"]["id"].as_str().unwrap().to_string();
    assert_eq!(made["tag"]["color"], "#1f9d57", "{made}");
    let listed = a.ok(Method::GET, "/api/v1/tags", None).await;
    assert!(
        listed
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["name"] == "Waiting"),
        "{listed}"
    );

    let path = format!("/api/v1/tasks/{}/tags/{tag}", a.c.open);
    let on = a.ok(Method::PUT, &path, None).await;
    assert_eq!(on["changed"], true, "{on}");
    let task = a
        .ok(Method::GET, &format!("/api/v1/tasks/{}", a.c.open), None)
        .await;
    assert_eq!(task["task"]["tags"][0]["name"], "Waiting", "{task}");
    let off = a.ok(Method::DELETE, &path, None).await;
    assert_eq!(off["changed"], true, "{off}");
    assert_eq!(a.server_devices().await, vec!["api".to_string()]);
}

#[tokio::test]
async fn clients_are_created_and_changed() {
    let a = Api::start().await;
    // the catalog's client fills a client limit of one
    set_capabilities(
        a.h.pool(),
        &a.user,
        json!({"version": 1, "label": "Some",
               "limits": {"workspaces": null, "clients": 5, "projects": null, "tasks": null},
               "features": ["api"]}),
    )
    .await;

    let made = a
        .ok(
            Method::POST,
            "/api/v1/clients",
            Some(json!({"name": "Globex", "hourly_rate_cents": 9000})),
        )
        .await;
    let id = made["client"]["id"].as_str().unwrap().to_string();
    assert_eq!(made["client"]["currency"], "EUR", "{made}");

    let path = format!("/api/v1/clients/{id}");
    let changed = a
        .ok(Method::PATCH, &path, Some(json!({"name": "Globex Inc."})))
        .await;
    assert_eq!(changed["client"]["name"], "Globex Inc.", "{changed}");
    assert_eq!(changed["client"]["hourly_rate_cents"], 9000);
    let listed = a.ok(Method::GET, "/api/v1/clients", None).await;
    assert!(listed.to_string().contains("Globex Inc."), "{listed}");

    let clash = a
        .call(
            Method::PATCH,
            &path,
            Some(json!({"client_id": "other", "name": "X"})),
        )
        .await;
    assert_eq!(clash.status, StatusCode::BAD_REQUEST, "{}", clash.json);
    let missing = a
        .call(
            Method::PATCH,
            "/api/v1/clients/nope",
            Some(json!({"name": "X"})),
        )
        .await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND, "{}", missing.json);
    assert_eq!(a.server_devices().await, vec!["api".to_string()]);
}

#[tokio::test]
async fn projects_are_created_and_changed() {
    let a = Api::start().await;

    let made = a
        .ok(
            Method::POST,
            "/api/v1/projects",
            Some(json!({"name": "Shop", "client_id": a.c.client})),
        )
        .await;
    let id = made["project"]["id"].as_str().unwrap().to_string();
    assert_eq!(made["project"]["default_task_type"], "timed", "{made}");

    let path = format!("/api/v1/projects/{id}");
    let changed = a
        .ok(
            Method::PATCH,
            &path,
            Some(json!({"name": "Shop relaunch", "hourly_rate_cents": 9000})),
        )
        .await;
    assert_eq!(changed["project"]["name"], "Shop relaunch", "{changed}");
    assert_eq!(changed["project"]["client"], "Acme");
    let listed = a.ok(Method::GET, "/api/v1/projects", None).await;
    assert!(listed.to_string().contains("Shop relaunch"), "{listed}");

    let missing = a
        .call(
            Method::PATCH,
            "/api/v1/projects/nope",
            Some(json!({"name": "X"})),
        )
        .await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND, "{}", missing.json);
    assert_eq!(a.server_devices().await, vec!["api".to_string()]);
}
