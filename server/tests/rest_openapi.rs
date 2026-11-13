//! `GET /api/v1/openapi.json` describes every REST route, and the REST API
//! covers every MCP tool. The router is built from the same table as the
//! document, so a route cannot be served without being described.

mod common;

use std::collections::BTreeSet;

use common::rest::RestHarness;
use common::unique_user_id;
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};
use sync_api::rest::table;

#[tokio::test]
async fn the_document_is_public_and_names_its_server() {
    let h = RestHarness::start().await;

    let answer = h.raw(None, Method::GET, "/api/v1/openapi.json", None).await;

    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(answer.json["openapi"], "3.1.0");
    assert_eq!(answer.json["servers"][0]["url"], "/api/v1");
    assert_eq!(
        answer.json["components"]["securitySchemes"]["bearer"]["scheme"],
        "bearer"
    );
}

#[tokio::test]
async fn every_mcp_tool_has_a_rest_route() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-openapi");
    let response = h
        .mcp
        .rpc(
            Some(&h.mcp.token(&user)),
            json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
        )
        .await;
    let listed: Value = response.json().await.unwrap();
    let tools: BTreeSet<String> = listed["result"]["tools"]
        .as_array()
        .expect("a tool list")
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(tools.len(), 23, "{tools:?}");

    let covered: BTreeSet<String> = table::routes()
        .iter()
        .flat_map(|route| route.tools.iter().map(|tool| tool.to_string()))
        .collect();

    assert_eq!(covered, tools);
}

#[tokio::test]
async fn every_route_is_in_the_document_with_its_errors() {
    let h = RestHarness::start().await;
    let doc = h
        .raw(None, Method::GET, "/api/v1/openapi.json", None)
        .await
        .json;

    for route in table::routes() {
        let op = &doc["paths"][route.path][route.method.to_lowercase()];
        assert!(
            op.is_object(),
            "{} {} is documented",
            route.method,
            route.path
        );
        for status in ["200", "400", "401", "402", "429", "500"] {
            assert!(
                op["responses"][status].is_object(),
                "{} {} documents {status}",
                route.method,
                route.path
            );
        }
        assert!(
            op["responses"]["200"]["content"]["application/json"]["example"].is_object()
                || op["responses"]["200"]["content"]["application/json"]["example"].is_array(),
            "{} {} has an example",
            route.method,
            route.path
        );
    }
}

#[tokio::test]
async fn path_parameters_are_parameters_not_body_fields() {
    let h = RestHarness::start().await;
    let doc = h
        .raw(None, Method::GET, "/api/v1/openapi.json", None)
        .await
        .json;

    let update = &doc["paths"]["/entries/{entry_id}"]["patch"];
    let body = &update["requestBody"]["content"]["application/json"]["schema"];
    assert!(body["properties"]["timezone"].is_object(), "{body}");
    assert!(body["properties"].get("entry_id").is_none(), "{body}");
    let params = update["parameters"].as_array().unwrap();
    assert!(params
        .iter()
        .any(|p| p["name"] == "entry_id" && p["in"] == "path" && p["required"] == true));

    assert_eq!(
        update["requestBody"]["required"], true,
        "timezone is required"
    );
    let stop = &doc["paths"]["/timers/{task_id}/stop"]["post"];
    assert_eq!(stop["requestBody"]["required"], false, "a note is optional");

    let delete = &doc["paths"]["/entries/{entry_id}"]["delete"];
    let params = delete["parameters"].as_array().unwrap();
    assert!(params
        .iter()
        .any(|p| p["name"] == "timezone" && p["in"] == "query" && p["required"] == true));
    let list = &doc["paths"]["/tasks"]["get"];
    assert!(list["parameters"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["name"] == "limit" && p["in"] == "query" && p["required"] == false));
}

#[tokio::test]
async fn every_documented_route_is_served() {
    let h = RestHarness::start().await;
    let key = h.key(&unique_user_id("rest-openapi")).await;

    for route in table::routes() {
        let path = format!(
            "/api/v1{}",
            route
                .path
                .replace("{task_id}", "missing")
                .replace("{entry_id}", "missing")
                .replace("{date}", "2026-12-24")
        );
        let method = Method::from_bytes(route.method.as_bytes()).unwrap();
        let answer = h.send(&key, method, &path, Some(&json!({}))).await;
        assert_ne!(answer.status, StatusCode::METHOD_NOT_ALLOWED, "{path}");
        assert!(
            answer.json["error"].is_string() || answer.status == StatusCode::OK,
            "{} {path}: {} answers from a handler, not the router",
            route.method,
            answer.status
        );
    }
}

#[tokio::test]
async fn each_call_is_described_in_its_own_words_not_by_a_pointer_to_mcp() {
    let h = RestHarness::start().await;
    let doc = h
        .raw(None, Method::GET, "/api/v1/openapi.json", None)
        .await
        .json;

    for route in table::routes() {
        let op = &doc["paths"][route.path][route.method.to_lowercase()];
        let description = op["description"].as_str().unwrap_or_default();
        assert!(
            description.len() > 40 && !description.starts_with("Does what"),
            "{} {} has its own description: {description:?}",
            route.method,
            route.path
        );
    }
    let tasks = doc["paths"]["/tasks"]["get"]["description"]
        .as_str()
        .unwrap();
    assert!(tasks.contains("task_type"), "{tasks}");
    let params = doc["paths"]["/tasks"]["get"]["parameters"]
        .as_array()
        .unwrap();
    assert!(
        params.iter().any(|p| p["name"] == "task_type"),
        "{params:?}"
    );
}
