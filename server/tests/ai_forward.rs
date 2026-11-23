//! `POST /integrations/ai/{provider}`: the AI chat's requests reach the
//! service only through this server, with the key the app sends along, for an
//! account whose plan has the AI chat, and only the chat's own paths. Or with
//! the key kept in the account (`PUT /integrations/{provider}/key`), when the
//! app sends none. One stand-in answers for all three services and reports
//! what it was sent.

mod common;

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::extract::{OriginalUri, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use common::{
    free, migrated_pool, set_capabilities, spawn_app, test_config, unique_user_id, MockIssuer,
    AUDIENCE,
};
use serde_json::{json, Value};
use sync_api::config::AiApiUrls;
use sync_api::sealed::generate_secret_base64;

const GOOD_KEY: &str = "sk-good";

/// What the stand-in saw: the path, the key header and the body.
#[derive(Default, Clone)]
struct Seen(Arc<Mutex<Vec<(String, HeaderMap, Value)>>>);

/// `401` for any key but `GOOD_KEY`, in whichever header that service uses;
/// otherwise the body it was sent, echoed back, with a `retry-after`.
async fn stand_in(
    State(seen): State<Seen>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    body: Option<Json<Value>>,
) -> (StatusCode, HeaderMap, Json<Value>) {
    let body = body.map(|Json(b)| b).unwrap_or(Value::Null);
    seen.0
        .lock()
        .unwrap()
        .push((uri.to_string(), headers.clone(), body.clone()));
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let good = header("x-api-key") == Some(GOOD_KEY)
        || header("x-goog-api-key") == Some(GOOD_KEY)
        || header("authorization") == Some(&format!("Bearer {GOOD_KEY}"));
    let mut out = HeaderMap::new();
    out.insert("retry-after", "7".parse().unwrap());
    out.insert("x-other", "not passed on".parse().unwrap());
    if !good {
        return (
            StatusCode::UNAUTHORIZED,
            out,
            Json(json!({ "error": "invalid key" })),
        );
    }
    (StatusCode::OK, out, Json(json!({ "echo": body })))
}

async fn start_stand_in(seen: Seen) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = Router::new()
        .route("/v1/messages", post(stand_in))
        .route("/v1/models", get(stand_in))
        .route("/v1/responses", post(stand_in))
        .route("/v1beta/models", get(stand_in))
        .route("/v1beta/models/{call}", post(stand_in))
        .with_state(seen);
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{addr}")
}

struct App {
    addr: SocketAddr,
    mock: MockIssuer,
    client: reqwest::Client,
    seen: Seen,
}

async fn app() -> App {
    app_with(Some(generate_secret_base64())).await
}

/// `secret`: the server's `INTEGRATION_KEY_SECRET`; none, and it can store no key.
async fn app_with(secret: Option<String>) -> App {
    let mock = MockIssuer::start().await;
    let seen = Seen::default();
    let url = start_stand_in(seen.clone()).await;
    let config = sync_api::Config {
        ai_api_urls: AiApiUrls {
            anthropic: url.clone(),
            openai: url.clone(),
            google: url,
        },
        integration_key_secret: secret,
        ..test_config(mock.base_url(), AUDIENCE, None)
    };
    let (addr, _server) = spawn_app(config).await;
    App {
        addr,
        mock,
        client: reqwest::Client::new(),
        seen,
    }
}

impl App {
    async fn forward(
        &self,
        user: Option<&str>,
        provider: &str,
        body: Value,
    ) -> (StatusCode, Value) {
        let mut request = self
            .client
            .post(format!("http://{}/integrations/ai/{provider}", self.addr))
            .json(&body);
        if let Some(user) = user {
            request = request.bearer_auth(self.mock.token(user, AUDIENCE, 3600));
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    async fn key(
        &self,
        method: reqwest::Method,
        user: &str,
        provider: &str,
        key: Option<&str>,
    ) -> (StatusCode, Value) {
        let mut request = self
            .client
            .request(
                method,
                format!("http://{}/integrations/{provider}/key", self.addr),
            )
            .bearer_auth(self.mock.token(user, AUDIENCE, 3600));
        if let Some(key) = key {
            request = request.json(&json!({ "key": key }));
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    async fn store(&self, user: &str, provider: &str, key: &str) -> (StatusCode, Value) {
        self.key(reqwest::Method::PUT, user, provider, Some(key))
            .await
    }

    async fn forget(&self, user: &str, provider: &str) -> StatusCode {
        self.key(reqwest::Method::DELETE, user, provider, None)
            .await
            .0
    }

    async fn connected(&self, user: &str, provider: &str) -> bool {
        let response = self
            .client
            .get(format!("http://{}/integrations/{provider}", self.addr))
            .bearer_auth(self.mock.token(user, AUDIENCE, 3600))
            .send()
            .await
            .unwrap();
        let status: Value = response.json().await.unwrap();
        status["connected"] == true
    }

    fn seen(&self) -> Vec<(String, HeaderMap, Value)> {
        self.seen.0.lock().unwrap().clone()
    }
}

fn message(key: &str) -> Value {
    json!({
        "key": key,
        "method": "POST",
        "path": "/v1/messages",
        "body": { "model": "claude-x", "messages": [{ "role": "user", "content": "Hi" }] },
    })
}

#[tokio::test]
async fn a_request_goes_on_with_the_key_and_the_answer_comes_back_wrapped() {
    let app = app().await;
    let user = unique_user_id("ai");
    let (status, answer) = app
        .forward(Some(&user), "anthropic", message(GOOD_KEY))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["status"], 200);
    assert_eq!(answer["body"]["echo"]["model"], "claude-x");
    assert_eq!(answer["headers"], json!({ "retry-after": "7" }));

    let seen = app.seen();
    let (path, headers, body) = seen.last().unwrap();
    assert_eq!(path, "/v1/messages");
    assert_eq!(headers["x-api-key"], GOOD_KEY);
    assert_eq!(headers["anthropic-version"], "2023-06-01");
    // the key goes in the service's header, never in what it is sent
    assert!(!body.to_string().contains(GOOD_KEY));
    // nor the sign-in: that is for this server only
    assert!(headers.get("authorization").is_none());
}

#[tokio::test]
async fn each_service_gets_the_key_in_its_own_header() {
    let app = app().await;
    let user = unique_user_id("ai");
    let (_, answer) = app
        .forward(
            Some(&user),
            "openai",
            json!({ "key": GOOD_KEY, "method": "POST", "path": "/v1/responses", "body": {} }),
        )
        .await;
    assert_eq!(answer["status"], 200);
    let (_, answer) = app
        .forward(
            Some(&user),
            "google",
            json!({ "key": GOOD_KEY, "method": "GET", "path": "/v1beta/models?pageSize=1" }),
        )
        .await;
    assert_eq!(answer["status"], 200);
    let seen = app.seen();
    assert_eq!(seen[0].1["authorization"], format!("Bearer {GOOD_KEY}"));
    assert_eq!(seen[1].0, "/v1beta/models?pageSize=1");
    assert_eq!(seen[1].1["x-goog-api-key"], GOOD_KEY);
}

#[tokio::test]
async fn the_services_refusal_comes_back_wrapped_not_as_this_apis_status() {
    let app = app().await;
    let user = unique_user_id("ai");
    let (status, answer) = app
        .forward(Some(&user), "anthropic", message("sk-bad"))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["status"], 401);
}

#[tokio::test]
async fn only_a_signed_in_account_with_the_ai_chat_is_forwarded() {
    let app = app().await;
    let (status, _) = app.forward(None, "anthropic", message(GOOD_KEY)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let user = unique_user_id("ai-free");
    set_capabilities(&migrated_pool().await, &user, free()).await;
    let (status, _) = app
        .forward(Some(&user), "anthropic", message(GOOD_KEY))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(app.seen().is_empty(), "nothing reached the service");
}

#[tokio::test]
async fn only_the_chats_own_requests_are_forwarded() {
    let app = app().await;
    let user = unique_user_id("ai");
    for body in [
        json!({ "key": GOOD_KEY, "method": "POST", "path": "/v1/files", "body": {} }),
        json!({ "key": GOOD_KEY, "method": "GET", "path": "/v1/messages" }),
        json!({ "key": GOOD_KEY, "method": "DELETE", "path": "/v1/messages" }),
        // a POST without a body, a GET with one
        json!({ "key": GOOD_KEY, "method": "POST", "path": "/v1/messages" }),
        json!({ "key": GOOD_KEY, "method": "GET", "path": "/v1/models?limit=1", "body": {} }),
        json!({ "key": "", "method": "POST", "path": "/v1/messages", "body": {} }),
        json!({ "key": "sk with space", "method": "POST", "path": "/v1/messages", "body": {} }),
    ] {
        let (status, _) = app.forward(Some(&user), "anthropic", body.clone()).await;
        assert!(
            status == StatusCode::FORBIDDEN || status == StatusCode::BAD_REQUEST,
            "{body}: {status}"
        );
    }
    let (status, _) = app.forward(Some(&user), "mistral", message(GOOD_KEY)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(app.seen().is_empty(), "nothing reached the service");
}

/// The chat's request with no key along: the server takes the stored one.
fn message_without_key() -> Value {
    let mut body = message("");
    body.as_object_mut().unwrap().remove("key");
    body
}

#[tokio::test]
async fn a_key_kept_in_the_account_is_checked_stored_and_used() {
    let app = app().await;
    let user = unique_user_id("ai");

    let (status, _) = app.store(&user, "anthropic", "sk-bad").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "the service refused it");
    assert!(!app.connected(&user, "anthropic").await);

    let (status, answer) = app.store(&user, "anthropic", GOOD_KEY).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["name"], "", "an AI service names no account");
    assert!(app.connected(&user, "anthropic").await);
    let checked = app.seen();
    assert_eq!(checked.last().unwrap().0, "/v1/models?limit=1");

    let (status, answer) = app
        .forward(Some(&user), "anthropic", message_without_key())
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["status"], 200);
    let seen = app.seen();
    let (path, headers, _) = seen.last().unwrap();
    assert_eq!(path, "/v1/messages");
    assert_eq!(headers["x-api-key"], GOOD_KEY);

    assert_eq!(app.forget(&user, "anthropic").await, StatusCode::NO_CONTENT);
    let (status, _) = app
        .forward(Some(&user), "anthropic", message_without_key())
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "no key stored any more");
}

#[tokio::test]
async fn a_stored_key_belongs_to_one_service_and_one_account() {
    let app = app().await;
    let user = unique_user_id("ai");
    app.store(&user, "anthropic", GOOD_KEY).await;
    let before = app.seen().len();

    let other = json!({ "method": "POST", "path": "/v1/responses", "body": {} });
    let (status, _) = app.forward(Some(&user), "openai", other).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = app
        .forward(
            Some(&unique_user_id("ai")),
            "anthropic",
            message_without_key(),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(app.seen().len(), before, "nothing reached the service");
}

#[tokio::test]
async fn a_key_sent_along_is_used_over_the_stored_one() {
    let app = app().await;
    let user = unique_user_id("ai");
    app.store(&user, "anthropic", GOOD_KEY).await;
    let (_, answer) = app
        .forward(Some(&user), "anthropic", message("sk-bad"))
        .await;
    assert_eq!(answer["status"], 401);
}

#[tokio::test]
async fn only_an_account_with_the_ai_chat_can_store_an_ai_key() {
    let app = app().await;
    let user = unique_user_id("ai-free");
    set_capabilities(&migrated_pool().await, &user, free()).await;
    let (status, _) = app.store(&user, "anthropic", GOOD_KEY).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(app.seen().is_empty(), "the key was not even checked");
}

#[tokio::test]
async fn a_server_that_cannot_seal_keys_still_forwards_a_key_sent_along() {
    let app = app_with(None).await;
    let user = unique_user_id("ai");
    let (status, _) = app.store(&user, "anthropic", GOOD_KEY).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let (status, _) = app
        .forward(Some(&user), "anthropic", message_without_key())
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let (_, answer) = app
        .forward(Some(&user), "anthropic", message(GOOD_KEY))
        .await;
    assert_eq!(answer["status"], 200);
}
