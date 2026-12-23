//! `DELETE /account`: deletes every row the server keeps for the caller and
//! the caller's Logto user, only with the confirmation, and nothing of
//! anyone else's. Logto is a stand-in that knows one machine app.

mod common;

use std::sync::{Arc, Mutex};

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{delete, post};
use axum::{Json, Router};
use common::upload::{task_put, Device, Harness};
use common::{test_config, unique_user_id, MockIssuer, AUDIENCE};
use serde_json::{json, Value};
use sync_api::logto_admin::LogtoAdminConfig;
use sync_api::routes::account_delete::CONFIRM;

const CLIENT_ID: &str = "m2m-app";
const CLIENT_SECRET: &str = "m2m-secret";
const ADMIN_TOKEN: &str = "management-token";

/// What the stand-in Logto saw, and whether it fails user deletes.
#[derive(Clone, Default)]
struct Logto {
    deleted: Arc<Mutex<Vec<String>>>,
    token_forms: Arc<Mutex<Vec<String>>>,
    fail_deletes: Arc<Mutex<bool>>,
}

async fn token(
    State(logto): State<Logto>,
    headers: HeaderMap,
    form: String,
) -> (StatusCode, Json<Value>) {
    use base64::Engine;
    let expected = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{CLIENT_ID}:{CLIENT_SECRET}"))
    );
    if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some(expected.as_str()) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "invalid_client" })),
        );
    }
    logto.token_forms.lock().unwrap().push(form);
    (
        StatusCode::OK,
        Json(json!({ "access_token": ADMIN_TOKEN, "token_type": "Bearer" })),
    )
}

async fn delete_user(
    State(logto): State<Logto>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> StatusCode {
    let bearer = format!("Bearer {ADMIN_TOKEN}");
    if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some(bearer.as_str()) {
        return StatusCode::UNAUTHORIZED;
    }
    if *logto.fail_deletes.lock().unwrap() {
        return StatusCode::INTERNAL_SERVER_ERROR;
    }
    logto.deleted.lock().unwrap().push(id);
    StatusCode::NO_CONTENT
}

async fn start_logto(logto: Logto) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = Router::new()
        .route("/oidc/token", post(token))
        .route("/api/users/{id}", delete(delete_user))
        .with_state(logto);
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{addr}")
}

/// The app with account deletion pointed at a fresh stand-in Logto.
async fn harness() -> (Harness, Logto) {
    let logto = Logto::default();
    let endpoint = start_logto(logto.clone()).await;
    let mock = MockIssuer::start().await;
    let mut config = test_config(mock.base_url(), AUDIENCE, None);
    config.logto_admin = Some(LogtoAdminConfig {
        endpoint,
        client_id: CLIENT_ID.to_string(),
        client_secret: CLIENT_SECRET.to_string(),
        resource: "https://default.logto.app/api".to_string(),
    });
    (Harness::from_parts(mock, config).await, logto)
}

async fn delete_account(h: &Harness, device: &Device, body: Value) -> (StatusCode, Value) {
    let response = h
        .client
        .delete(format!("http://{}/account", h.addr))
        .bearer_auth(&device.token)
        .json(&body)
        .send()
        .await
        .expect("the test app responds");
    let status = StatusCode::from_u16(response.status().as_u16()).unwrap();
    (status, response.json().await.unwrap_or(Value::Null))
}

/// Every row the server keeps for `user_id`, in all tables together.
async fn rows_of(h: &Harness, user_id: &str) -> i64 {
    let mut tables: Vec<&str> = sync_api::schema::SYNCED_TABLES.to_vec();
    tables.extend([
        "sync_change_log",
        "integration_keys",
        "api_keys",
        "account_capabilities",
        "share_links",
        "project_share_links",
        "task_number_counters",
        "timer_leases",
    ]);
    let mut total = 0;
    for table in tables {
        let count: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT COUNT(*) FROM {table} WHERE user_id = $1"
        )))
        .bind(user_id)
        .fetch_one(&h.pool)
        .await
        .expect("counting rows");
        total += count;
    }
    total
}

/// A user with synced data, an integration key, an API key and capabilities.
async fn user_with_everything(h: &Harness, label: &str) -> Device {
    let device = h.device(&unique_user_id(label), "desktop");
    h.upload_ok(
        &device,
        json!([task_put(
            &device,
            1,
            &format!("{}-t", device.user_id),
            "Build"
        )]),
    )
    .await;
    sqlx::query(
        "INSERT INTO integration_keys (user_id, provider, nonce, ciphertext) VALUES ($1, 'linear', 'n', 'c')",
    )
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO api_keys (id, user_id, name, key_hash, prefix) VALUES ($1, $2, 'k', $3, 'p')",
    )
    .bind(format!("{}-key", device.user_id))
    .bind(&device.user_id)
    .bind(device.user_id.as_bytes())
    .execute(&h.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO account_capabilities (user_id, capabilities) VALUES ($1, '{}')")
        .bind(&device.user_id)
        .execute(&h.pool)
        .await
        .unwrap();
    assert!(rows_of(h, &device.user_id).await > 0);
    device
}

#[tokio::test]
async fn deletes_every_row_and_the_logto_user_of_the_caller_only() {
    let (h, logto) = harness().await;
    let owner = user_with_everything(&h, "delete-owner").await;
    let other = user_with_everything(&h, "delete-other").await;
    let other_rows = rows_of(&h, &other.user_id).await;

    let (status, body) = delete_account(&h, &owner, json!({ "confirm": CONFIRM })).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["deleted"], json!(5)); // workspace, project, two tasks, tag
    assert_eq!(rows_of(&h, &owner.user_id).await, 0);
    assert_eq!(
        rows_of(&h, &other.user_id).await,
        other_rows,
        "another user's rows stay"
    );
    assert_eq!(*logto.deleted.lock().unwrap(), vec![owner.user_id.clone()]);
    let form = logto.token_forms.lock().unwrap()[0].clone();
    assert!(form.contains("grant_type=client_credentials"), "{form}");
    assert!(
        form.contains("resource=https%3A%2F%2Fdefault.logto.app%2Fapi"),
        "{form}"
    );
}

#[tokio::test]
async fn without_the_confirmation_nothing_is_deleted() {
    let (h, logto) = harness().await;
    let owner = user_with_everything(&h, "delete-unconfirmed").await;
    let rows = rows_of(&h, &owner.user_id).await;

    for body in [
        json!({}),
        json!({ "confirm": "delete all my data" }),
        Value::Null,
    ] {
        let (status, _) = delete_account(&h, &owner, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    assert_eq!(rows_of(&h, &owner.user_id).await, rows);
    assert!(logto.deleted.lock().unwrap().is_empty());
}

#[tokio::test]
async fn when_logto_fails_the_data_is_gone_and_a_retry_finishes() {
    let (h, logto) = harness().await;
    let owner = user_with_everything(&h, "delete-logto-down").await;
    *logto.fail_deletes.lock().unwrap() = true;

    let (status, _) = delete_account(&h, &owner, json!({ "confirm": CONFIRM })).await;

    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(rows_of(&h, &owner.user_id).await, 0);

    *logto.fail_deletes.lock().unwrap() = false;
    let (status, body) = delete_account(&h, &owner, json!({ "confirm": CONFIRM })).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["deleted"], json!(0));
    assert_eq!(*logto.deleted.lock().unwrap(), vec![owner.user_id.clone()]);
}

#[tokio::test]
async fn without_logto_admin_settings_the_route_is_not_there() {
    let h = Harness::start().await;
    let owner = h.device(&unique_user_id("delete-not-set-up"), "desktop");

    let (status, _) = delete_account(&h, &owner, json!({ "confirm": CONFIRM })).await;

    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    let account: Value = h
        .client
        .get(format!("http://{}/account", h.addr))
        .bearer_auth(&owner.token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(account["canDeleteAccount"], json!(false));
}

#[tokio::test]
async fn get_account_says_deletion_is_there() {
    let (h, _) = harness().await;
    let owner = h.device(&unique_user_id("delete-advertised"), "desktop");

    let account: Value = h
        .client
        .get(format!("http://{}/account", h.addr))
        .bearer_auth(&owner.token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    assert_eq!(account["canDeleteAccount"], json!(true));
}
