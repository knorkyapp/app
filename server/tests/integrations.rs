//! `/integrations/{linear,github}*`: a user's token is checked with the
//! service, stored sealed, used for forwarded requests, never handed back,
//! and only ever the caller's own. Linear and GitHub are stand-ins here: each
//! knows one good token.

mod common;

use std::net::SocketAddr;

use axum::extract::{Path, RawQuery};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use common::{database_url, spawn_app, test_config, unique_user_id, MockIssuer, AUDIENCE};
use serde_json::{json, Value};
use sqlx::PgPool;
use sync_api::sealed::{generate_secret_base64, KeySealer};

const GOOD_KEY: &str = "lin_api_good";
const GOOD_TOKEN: &str = "ghp_good";

/// Answers like Linear: `401` for any key but `GOOD_KEY`; otherwise the
/// viewer, or the query it was sent echoed back, with a rate-limit header.
async fn stand_in_linear(
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> (StatusCode, HeaderMap, Json<Value>) {
    let mut out = HeaderMap::new();
    out.insert(
        "x-ratelimit-requests-reset",
        "1700000000000".parse().unwrap(),
    );
    if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some(GOOD_KEY) {
        return (
            StatusCode::UNAUTHORIZED,
            out,
            Json(json!({ "errors": [{ "message": "auth" }] })),
        );
    }
    let query = body["query"].as_str().unwrap_or_default();
    if query.contains("viewer") {
        return (
            StatusCode::OK,
            out,
            Json(json!({ "data": { "viewer": { "id": "u", "name": "Ada" } } })),
        );
    }
    (
        StatusCode::OK,
        out,
        Json(json!({ "data": { "echo": body } })),
    )
}

async fn start_linear() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            Router::new().route("/graphql", post(stand_in_linear)),
        )
        .await
        .unwrap();
    });
    format!("http://{addr}/graphql")
}

/// The rate-limit headers GitHub sends, and a `401` for any token but
/// `GOOD_TOKEN`.
fn github_answer(headers: &HeaderMap, body: Value) -> (StatusCode, HeaderMap, Json<Value>) {
    let mut out = HeaderMap::new();
    out.insert("x-ratelimit-remaining", "41".parse().unwrap());
    out.insert("x-ratelimit-reset", "1700000000".parse().unwrap());
    out.insert("x-other", "not passed on".parse().unwrap());
    let auth = headers.get("authorization").and_then(|v| v.to_str().ok());
    if auth != Some(&format!("Bearer {GOOD_TOKEN}")) {
        return (
            StatusCode::UNAUTHORIZED,
            out,
            Json(json!({ "message": "Bad credentials" })),
        );
    }
    (StatusCode::OK, out, Json(body))
}

async fn start_github() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router =
        Router::new()
            .route(
                "/user",
                get(|headers: HeaderMap| async move {
                    github_answer(&headers, json!({ "login": "octocat" }))
                }),
            )
            .route(
                "/search/issues",
                get(|headers: HeaderMap, RawQuery(query): RawQuery| async move {
                    github_answer(&headers, json!({ "query": query }))
                }),
            )
            .route(
                "/repos/{owner}/{repo}/issues/{number}",
                get(
                    |headers: HeaderMap,
                     Path((owner, repo, number)): Path<(String, String, u64)>| async move {
                        github_answer(
                            &headers,
                            json!({ "repo": format!("{owner}/{repo}"), "number": number }),
                        )
                    },
                ),
            );
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{addr}")
}

struct App {
    addr: SocketAddr,
    mock: MockIssuer,
    client: reqwest::Client,
    secret: Option<String>,
}

async fn app(secret: Option<String>) -> App {
    let mock = MockIssuer::start().await;
    let config = sync_api::Config {
        integration_key_secret: secret.clone(),
        linear_api_url: start_linear().await,
        github_api_url: start_github().await,
        ..test_config(mock.base_url(), AUDIENCE, None)
    };
    let (addr, _server) = spawn_app(config).await;
    App {
        addr,
        mock,
        client: reqwest::Client::new(),
        secret,
    }
}

async fn app_with_secret() -> App {
    app(Some(generate_secret_base64())).await
}

impl App {
    /// Puts `key` in the table as this server would have sealed it, under
    /// `secret` — without asking Linear first.
    async fn store_directly(&self, user: &str, key: &str, secret: &str) {
        let sealed = KeySealer::from_base64(secret)
            .unwrap()
            .seal(user, "linear", key);
        let pool = PgPool::connect(&database_url()).await.unwrap();
        sqlx::query(
            "INSERT INTO integration_keys (user_id, provider, nonce, ciphertext) VALUES ($1, 'linear', $2, $3)
             ON CONFLICT (user_id, provider) DO UPDATE SET nonce = EXCLUDED.nonce, ciphertext = EXCLUDED.ciphertext",
        )
        .bind(user)
        .bind(&sealed.nonce)
        .bind(&sealed.ciphertext)
        .execute(&pool)
        .await
        .unwrap();
    }

    fn request(&self, method: reqwest::Method, path: &str, user: &str) -> reqwest::RequestBuilder {
        self.client
            .request(method, format!("http://{}{path}", self.addr))
            .bearer_auth(self.mock.token(user, AUDIENCE, 3600))
    }

    async fn put_key(&self, user: &str, key: &str) -> (StatusCode, Value) {
        let response = self
            .request(reqwest::Method::PUT, "/integrations/linear/key", user)
            .json(&json!({ "key": key }))
            .send()
            .await
            .unwrap();
        (
            StatusCode::from_u16(response.status().as_u16()).unwrap(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    async fn put_github_token(&self, user: &str, token: &str) -> (StatusCode, Value) {
        let response = self
            .request(reqwest::Method::PUT, "/integrations/github/key", user)
            .json(&json!({ "key": token }))
            .send()
            .await
            .unwrap();
        (
            StatusCode::from_u16(response.status().as_u16()).unwrap(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    async fn github(&self, user: &str, path: &str) -> (StatusCode, Value) {
        let response = self
            .request(reqwest::Method::POST, "/integrations/github/rest", user)
            .json(&json!({ "path": path }))
            .send()
            .await
            .unwrap();
        (
            StatusCode::from_u16(response.status().as_u16()).unwrap(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    async fn provider_status(&self, user: &str, provider: &str) -> Value {
        self.request(
            reqwest::Method::GET,
            &format!("/integrations/{provider}"),
            user,
        )
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap()
    }

    async fn status(&self, user: &str) -> Value {
        self.request(reqwest::Method::GET, "/integrations/linear", user)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap()
    }

    async fn graphql(&self, user: &str, query: &str) -> (StatusCode, Value) {
        let response = self
            .request(reqwest::Method::POST, "/integrations/linear/graphql", user)
            .json(&json!({ "query": query, "variables": { "id": "x" } }))
            .send()
            .await
            .unwrap();
        (
            StatusCode::from_u16(response.status().as_u16()).unwrap(),
            response.json().await.unwrap_or(Value::Null),
        )
    }
}

#[tokio::test]
async fn a_good_key_is_stored_and_used_for_forwarded_requests() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");
    assert_eq!(
        app.status(&user).await,
        json!({ "available": true, "connected": false })
    );

    let (status, body) = app.put_key(&user, &format!("  {GOOD_KEY}\n")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!({ "name": "Ada" }));
    assert_eq!(
        app.status(&user).await,
        json!({ "available": true, "connected": true })
    );

    let (status, body) = app.graphql(&user, "query Issue { issue }").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], 200);
    assert_eq!(body["rateLimitReset"], "1700000000000");
    assert_eq!(
        body["body"]["data"]["echo"]["query"],
        "query Issue { issue }"
    );
    assert_eq!(
        body["body"]["data"]["echo"]["variables"],
        json!({ "id": "x" })
    );
}

#[tokio::test]
async fn a_key_linear_rejects_is_not_stored() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");

    let (status, body) = app.put_key(&user, "lin_api_wrong").await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "Linear rejected the key");
    assert_eq!(app.status(&user).await["connected"], false);
}

#[tokio::test]
async fn the_key_is_stored_sealed_and_never_sent_back() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");
    let (_, body) = app.put_key(&user, GOOD_KEY).await;
    assert!(!body.to_string().contains(GOOD_KEY));

    let pool = PgPool::connect(&database_url()).await.unwrap();
    let (ciphertext,): (Vec<u8>,) = sqlx::query_as(
        "SELECT ciphertext FROM integration_keys WHERE user_id = $1 AND provider = 'linear'",
    )
    .bind(&user)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!ciphertext
        .windows(GOOD_KEY.len())
        .any(|w| w == GOOD_KEY.as_bytes()));
    assert!(!app.status(&user).await.to_string().contains(GOOD_KEY));
}

#[tokio::test]
async fn one_users_key_is_not_anothers() {
    let app = app_with_secret().await;
    let owner = unique_user_id("linear");
    let other = unique_user_id("linear");
    app.put_key(&owner, GOOD_KEY).await;

    assert_eq!(app.status(&other).await["connected"], false);
    let (status, body) = app.graphql(&other, "query { x }").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"], "no Linear key is stored");
}

#[tokio::test]
async fn a_deleted_key_is_gone() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");
    app.put_key(&user, GOOD_KEY).await;

    let response = app
        .request(reqwest::Method::DELETE, "/integrations/linear/key", &user)
        .send()
        .await
        .unwrap();

    assert_eq!(response.status(), reqwest::StatusCode::NO_CONTENT);
    assert_eq!(app.status(&user).await["connected"], false);
    assert_eq!(
        app.graphql(&user, "query { x }").await.0,
        StatusCode::NOT_FOUND
    );
}

/// A revoked key is Linear's `401`, wrapped: the app must not read it as its
/// own sign-in having expired.
#[tokio::test]
async fn linears_own_refusal_comes_back_wrapped_not_as_this_apis_status() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");
    app.store_directly(&user, "lin_api_revoked", app.secret.as_deref().unwrap())
        .await;

    let (status, body) = app.graphql(&user, "query { x }").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], 401);
}

/// `INTEGRATION_KEY_SECRET` changed since the key was stored.
#[tokio::test]
async fn a_key_sealed_under_another_secret_asks_to_be_entered_again() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");
    app.store_directly(&user, GOOD_KEY, &generate_secret_base64())
        .await;

    let (status, body) = app.graphql(&user, "query { x }").await;

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["error"].as_str().unwrap().contains("enter it again"));
}

#[tokio::test]
async fn without_a_secret_the_server_says_it_cannot_store_keys() {
    let app = app(None).await;
    let user = unique_user_id("linear");

    assert_eq!(
        app.status(&user).await,
        json!({ "available": false, "connected": false })
    );
    assert_eq!(
        app.put_key(&user, GOOD_KEY).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        app.graphql(&user, "query { x }").await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
}

#[tokio::test]
async fn every_route_needs_a_sign_in() {
    let app = app_with_secret().await;
    let client = reqwest::Client::new();
    for (method, path) in [
        (reqwest::Method::GET, "/integrations/linear"),
        (reqwest::Method::PUT, "/integrations/linear/key"),
        (reqwest::Method::DELETE, "/integrations/linear/key"),
        (reqwest::Method::POST, "/integrations/linear/graphql"),
        (reqwest::Method::GET, "/integrations/github"),
        (reqwest::Method::PUT, "/integrations/github/key"),
        (reqwest::Method::DELETE, "/integrations/github/key"),
        (reqwest::Method::POST, "/integrations/github/rest"),
    ] {
        let response = client
            .request(method.clone(), format!("http://{}{path}", app.addr))
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            reqwest::StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
    }
}

/// What a stolen session could otherwise do: act in Linear as the user.
#[tokio::test]
async fn only_queries_are_forwarded() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");
    app.put_key(&user, GOOD_KEY).await;

    let (status, body) = app
        .graphql(&user, "mutation { webhookCreate(input: {}) { success } }")
        .await;

    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "only queries are forwarded to Linear");
}

#[tokio::test]
async fn a_key_with_a_line_break_inside_is_refused_before_linear_is_asked() {
    let app = app_with_secret().await;
    let user = unique_user_id("linear");

    let (status, body) = app.put_key(&user, "lin_api\r\nX-Other: 1").await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        body["error"],
        "the Linear key holds characters a key never has"
    );
}

#[tokio::test]
async fn a_good_github_token_is_stored_and_used_for_forwarded_reads() {
    let app = app_with_secret().await;
    let user = unique_user_id("github");
    assert_eq!(
        app.provider_status(&user, "github").await,
        json!({ "available": true, "connected": false })
    );

    let (status, body) = app.put_github_token(&user, GOOD_TOKEN).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!({ "name": "octocat" }));
    assert_eq!(
        app.provider_status(&user, "github").await["connected"],
        true
    );
    // one provider's token is not the other's
    assert_eq!(app.status(&user).await["connected"], false);

    let (status, body) = app.github(&user, "/repos/octo/hello/issues/7").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], 200);
    assert_eq!(body["body"], json!({ "repo": "octo/hello", "number": 7 }));
    assert_eq!(
        body["headers"],
        json!({ "x-ratelimit-remaining": "41", "x-ratelimit-reset": "1700000000" })
    );

    let (_, body) = app
        .github(&user, "/search/issues?q=repo%3Aocto%2Fhello&per_page=25")
        .await;
    assert_eq!(body["body"]["query"], "q=repo%3Aocto%2Fhello&per_page=25");
}

#[tokio::test]
async fn a_token_github_rejects_is_not_stored() {
    let app = app_with_secret().await;
    let user = unique_user_id("github");

    let (status, body) = app.put_github_token(&user, "ghp_wrong").await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "GitHub rejected the key");
    assert_eq!(
        app.provider_status(&user, "github").await["connected"],
        false
    );
    assert_eq!(
        app.github(&user, "/user").await,
        (
            StatusCode::NOT_FOUND,
            json!({ "error": "no GitHub key is stored" })
        )
    );
}

/// What a stolen session could otherwise do: act in GitHub as the user.
#[tokio::test]
async fn only_the_paths_the_app_reads_are_forwarded_to_github() {
    let app = app_with_secret().await;
    let user = unique_user_id("github");
    app.put_github_token(&user, GOOD_TOKEN).await;

    for path in [
        "/user/emails",
        "/repos/a/b/issues/1/comments",
        "//evil/user",
    ] {
        let (status, _) = app.github(&user, path).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}");
    }
}

#[tokio::test]
async fn a_deleted_github_token_is_gone_and_linears_stays() {
    let app = app_with_secret().await;
    let user = unique_user_id("github");
    app.put_github_token(&user, GOOD_TOKEN).await;
    app.put_key(&user, GOOD_KEY).await;

    let response = app
        .request(reqwest::Method::DELETE, "/integrations/github/key", &user)
        .send()
        .await
        .unwrap();

    assert_eq!(response.status(), reqwest::StatusCode::NO_CONTENT);
    assert_eq!(
        app.provider_status(&user, "github").await["connected"],
        false
    );
    assert_eq!(app.status(&user).await["connected"], true);
}

#[tokio::test]
async fn an_unknown_provider_is_not_found() {
    let app = app_with_secret().await;
    let user = unique_user_id("other");

    let response = app
        .request(reqwest::Method::GET, "/integrations/jira", &user)
        .send()
        .await
        .unwrap();

    assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);
}
