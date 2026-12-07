//! The REST reads answer exactly what the MCP tool of the same name answers
//! for the same arguments; GET takes them as query parameters. Bad values
//! are a 400 naming the parameter; a refused value a 422.

mod common;

use chrono::Utc;
use common::mcp::seed_catalog;
use common::rest::RestHarness;
use common::unique_user_id;
use reqwest::StatusCode;
use serde_json::{json, Value};

const ZONE: &str = "Europe/Berlin";

/// A REST read and the MCP tool it stands for, with the same arguments.
async fn same_answer(h: &RestHarness, user: &str, path: &str, tool: &str, args: Value) {
    let key = h.key(user).await;
    let rest = h.get(&key, path).await;
    let mcp = h.mcp.call(&h.mcp.token(user), tool, args).await;
    assert_eq!(rest.status, StatusCode::OK, "{path}: {}", rest.json);
    assert!(!mcp.is_error, "{tool}: {}", mcp.text);
    assert_eq!(rest.json, mcp.json, "{path} answers as {tool}");
}

fn today() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

#[tokio::test]
async fn clients_projects_and_tasks_answer_as_the_list_tools() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    let c = seed_catalog(&h.mcp, &user).await;

    same_answer(&h, &user, "/api/v1/clients", "list_clients", json!({})).await;
    same_answer(
        &h,
        &user,
        "/api/v1/clients?include_archived=true",
        "list_clients",
        json!({"include_archived": true}),
    )
    .await;
    same_answer(
        &h,
        &user,
        &format!(
            "/api/v1/projects?client_id={}&include_archived=true",
            c.client
        ),
        "list_projects",
        json!({"client_id": c.client, "include_archived": true}),
    )
    .await;
    same_answer(
        &h,
        &user,
        "/api/v1/tasks?status=all&limit=5&search=invoice",
        "list_tasks",
        json!({"status": "all", "limit": 5, "search": "invoice"}),
    )
    .await;
}

#[tokio::test]
async fn timers_answer_as_get_running_timers() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    let c = seed_catalog(&h.mcp, &user).await;
    let started = h
        .mcp
        .call(
            &h.mcp.token(&user),
            "start_timer",
            json!({"task_id": c.open}),
        )
        .await;
    assert!(!started.is_error, "{}", started.text);

    same_answer(&h, &user, "/api/v1/timers", "get_running_timers", json!({})).await;
}

#[tokio::test]
async fn reports_and_entries_answer_as_their_tools() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    seed_catalog(&h.mcp, &user).await;
    let day = today();

    same_answer(
        &h,
        &user,
        &format!(
            "/api/v1/reports/totals?from_date={day}&to_date={day}&timezone={ZONE}&group_by=task"
        ),
        "get_time_totals",
        json!({"from_date": day, "to_date": day, "timezone": ZONE, "group_by": "task"}),
    )
    .await;
    same_answer(
        &h,
        &user,
        &format!("/api/v1/reports/goals?timezone={ZONE}"),
        "get_goal_progress",
        json!({"timezone": ZONE}),
    )
    .await;
    same_answer(
        &h,
        &user,
        &format!("/api/v1/reports/earnings?timezone={ZONE}"),
        "get_earnings",
        json!({"timezone": ZONE}),
    )
    .await;
    same_answer(
        &h,
        &user,
        &format!("/api/v1/entries?from_date={day}&timezone={ZONE}"),
        "get_day_log",
        json!({"from_date": day, "timezone": ZONE}),
    )
    .await;
}

#[tokio::test]
async fn another_users_project_filter_finds_nothing() {
    let h = RestHarness::start().await;
    let owner = unique_user_id("rest-reads");
    let c = seed_catalog(&h.mcp, &owner).await;
    let stranger = h.key(&unique_user_id("rest-reads-other")).await;

    let answer = h
        .get(
            &stranger,
            &format!("/api/v1/tasks?project_id={}", c.website),
        )
        .await;

    assert_eq!(answer.status, StatusCode::OK, "{}", answer.json);
    assert_eq!(answer.json, json!([]));
}

#[tokio::test]
async fn a_bad_query_value_is_a_400_naming_it() {
    let h = RestHarness::start().await;
    let key = h.key(&unique_user_id("rest-reads")).await;

    for (path, name) in [
        ("/api/v1/clients?include_archived=yes", "include_archived"),
        ("/api/v1/tasks?limit=abc", "limit"),
    ] {
        let answer = h.get(&key, path).await;
        assert_eq!(
            answer.status,
            StatusCode::BAD_REQUEST,
            "{path}: {}",
            answer.json
        );
        let error = answer.json["error"].as_str().unwrap_or_default();
        assert!(error.contains(name), "{path}: {error}");
    }
}

#[tokio::test]
async fn a_missing_required_query_is_400() {
    let h = RestHarness::start().await;
    let key = h.key(&unique_user_id("rest-reads")).await;

    let answer = h
        .get(&key, "/api/v1/reports/totals?from_date=2026-10-01")
        .await;

    assert_eq!(answer.status, StatusCode::BAD_REQUEST, "{}", answer.json);
    assert!(answer.json["error"]
        .as_str()
        .unwrap_or_default()
        .contains("to_date"));
}

#[tokio::test]
async fn a_refused_argument_is_422() {
    let h = RestHarness::start().await;
    let key = h.key(&unique_user_id("rest-reads")).await;

    let answer = h.get(&key, "/api/v1/tasks?status=maybe").await;

    assert_eq!(answer.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(answer.json["error"], "status must be open, done or all.");
}

#[tokio::test]
async fn an_unknown_query_parameter_is_refused_by_name_not_ignored() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    seed_catalog(&h.mcp, &user).await;
    let key = h.key(&user).await;

    let typo = h.get(&key, "/api/v1/tasks?tasktype=todo").await;
    assert_eq!(typo.status, StatusCode::BAD_REQUEST, "{}", typo.json);
    let message = typo.json["error"].as_str().unwrap();
    assert!(message.contains("tasktype"), "{message}");
    assert!(
        message.contains("task_type"),
        "names the known ones: {message}"
    );

    let known = h.get(&key, "/api/v1/tasks?task_type=todo&status=all").await;
    assert_eq!(known.status, StatusCode::OK, "{}", known.json);
}

#[tokio::test]
async fn a_method_a_path_does_not_take_answers_405_with_an_error() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    let key = h.key(&user).await;

    let answer = h
        .send(&key, reqwest::Method::PUT, "/api/v1/tasks/t1", None)
        .await;
    assert_eq!(answer.status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(answer.json["error"].is_string(), "{}", answer.json);
}

#[tokio::test]
async fn deleting_an_entry_refuses_an_unknown_query_parameter_too() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    let key = h.key(&user).await;

    let answer = h
        .send(
            &key,
            reqwest::Method::DELETE,
            "/api/v1/entries/e1?timezon=Europe/Berlin",
            None,
        )
        .await;
    assert_eq!(answer.status, StatusCode::BAD_REQUEST, "{}", answer.json);
    let message = answer.json["error"].as_str().unwrap();
    assert!(
        message.contains("timezon") && message.contains("timezone"),
        "{message}"
    );
}

#[tokio::test]
async fn tasks_are_found_by_number_in_a_project() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    let c = seed_catalog(&h.mcp, &user).await;
    let key = h.key(&user).await;
    // "Write invoice" is the first task of the project, "Old invoice" (done)
    // the second. A number finds the task whatever its status.
    let path = format!("/api/v1/tasks?project_id={}&number=2", c.website);

    let answer = h.get(&key, &path).await;

    assert_eq!(answer.status, StatusCode::OK, "{}", answer.json);
    let rows = answer.json.as_array().expect("a list");
    assert_eq!(rows.len(), 1, "{}", answer.json);
    assert_eq!(rows[0]["id"], json!(c.done));
    assert_eq!(rows[0]["number"], json!(2));
}

#[tokio::test]
async fn a_status_still_filters_a_number_lookup() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-reads");
    let c = seed_catalog(&h.mcp, &user).await;
    let key = h.key(&user).await;
    let path = format!(
        "/api/v1/tasks?project_id={}&number=2&status=open",
        c.website
    );

    let answer = h.get(&key, &path).await;

    assert_eq!(answer.status, StatusCode::OK, "{}", answer.json);
    let rows = answer.json.as_array().expect("a list");
    assert!(rows.is_empty(), "{}", answer.json);
}
