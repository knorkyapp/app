//! The knorky API, as the sync connector calls it: a PowerSync token, the
//! account's status, the upload, and a row's change history — and the
//! tokens for Linear and GitHub the user keeps in their account
//! (`/integrations/*`).
//!
//! Pure request and response — nothing here touches the local database. The
//! wire format is version 1 of the upload protocol (see "Upload protocol" in
//! docs/sync.md).
//!
//! Every call sends the cached Logto access token; a `401` earns exactly one
//! forced refresh (naming the token that was refused, so two callers hitting
//! the same stale token refresh once between them) and one retry. What comes
//! back is sorted into [`ApiError`] by what the caller should *do*: retry
//! later, sign in again, stop until the app is updated, or give up on this
//! request.

use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use reqwest::{RequestBuilder, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::auth::access::AccessTokenSource;
use crate::auth::AuthError;

/// The upload protocol this build speaks. The API takes a range of them
/// (`minProtocol` to `protocol` in `GET /sync/status`); outside it, it
/// answers `426` and sync pauses until one side is updated.
pub const PROTOCOL: u32 = 17;

const PROTOCOL_HEADER: &str = "X-Sync-Protocol";
const DEVICE_HEADER: &str = "X-Sync-Device";
const CLIENT_HEADER: &str = "X-Sync-Client";

/// How long connecting to the API may take.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// How long any request may take — the API's own limit for everything but
/// the upload. Without a limit, a server that stops answering would hold a
/// sync transition indefinitely. What holds a halt is not an upload but a
/// hanging `resolve_credentials` (`/sync/token`): the SDK's download actor
/// forwards the disconnect to the running iteration as a `Stop` over a
/// bounded channel, and the iteration reads it only between steps.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// The upload's own limit: the API gives `POST /sync/upload` 120 s.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(120);

/// The HTTP client every [`Api`] should be built with: bounded connect and
/// request times ([`CONNECT_TIMEOUT`], [`REQUEST_TIMEOUT`]; the upload sets
/// its own). Falls back to reqwest's defaults only if the client cannot be
/// built at all.
pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
        .unwrap_or_else(|e| {
            log::warn!(
                "sync: could not build the API client with timeouts ({e}); using the defaults"
            );
            reqwest::Client::new()
        })
}

/// How much of an unexpected response body goes into an error message.
const BODY_EXCERPT: usize = 200;

/// What went wrong, sorted by what the caller should do about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApiError {
    /// Network failure, `5xx`, `429`, or an answer that made no sense. Try
    /// again later; nothing was decided.
    Retryable(String),
    /// Still `401` after a forced token refresh, or no token to be had: the
    /// user has to sign in again.
    Unauthorized,
    /// `426`: this build's protocol is no longer accepted.
    UpgradeRequired,
    /// Any other `4xx`: the server refused this request as such.
    Refused(u16, String),
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Retryable(m) => write!(f, "the sync server could not be reached: {m}"),
            Self::Unauthorized => write!(f, "the sync server did not accept the sign-in"),
            Self::UpgradeRequired => write!(f, "the sync server needs a newer version of the app"),
            Self::Refused(code, m) => {
                write!(f, "the sync server refused the request ({code}): {m}")
            }
        }
    }
}

impl std::error::Error for ApiError {}

/// One queued change, as `POST /sync/upload` takes it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadOp {
    /// The `ps_crud` id (`CrudEntry::client_id`). The API dedupes on it.
    pub op_id: i64,
    /// `PUT`, `PATCH` or `DELETE`.
    pub op: String,
    pub table: String,
    pub id: String,
    /// `null` for a delete.
    pub data: Option<Map<String, Value>>,
    /// `null`, `"backfill"` or `"restore"`.
    pub metadata: Option<String>,
}

/// The API's answer for one op, in the order the ops were sent.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum OpResult {
    Applied,
    Ignored {
        #[serde(default)]
        reason: String,
    },
    Rejected {
        code: u16,
        #[serde(default)]
        reason: String,
    },
}

/// `GET /sync/status`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    pub has_data: bool,
    pub rows: i64,
    /// The oldest and newest upload protocol the server takes; `None` from a
    /// server older than the range.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_protocol: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<u32>,
}

impl AccountStatus {
    /// Whether the server takes uploads in `protocol`. A server that does
    /// not name its range takes only its own, which is not known: no.
    pub fn takes(&self, protocol: u32) -> bool {
        matches!((self.min_protocol, self.protocol), (Some(min), Some(max)) if (min..=max).contains(&protocol))
    }
}

/// One entry of `GET /sync/history`, newest first.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeRecord {
    pub seq: i64,
    pub device_id: String,
    pub operation: String,
    pub status: String,
    #[serde(default)]
    pub changed: Value,
    #[serde(default)]
    pub previous: Option<Value>,
    #[serde(default)]
    pub client_time: Option<String>,
    pub applied_at: String,
}

#[derive(Deserialize)]
struct TokenBody {
    token: String,
    endpoint: String,
}

/// A PowerSync token and the address of the service it is for, as the API
/// hands them out together. The SDK takes the address once, when it
/// connects, and asks for tokens alone after that (`connector.rs`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceToken {
    pub endpoint: String,
    pub token: String,
}

#[derive(Serialize)]
struct UploadBody<'a> {
    ops: &'a [UploadOp],
}

#[derive(Deserialize)]
struct UploadAnswer {
    results: Vec<OpResult>,
}

#[derive(Deserialize)]
struct HistoryAnswer {
    changes: Vec<ChangeRecord>,
}

/// What `DELETE /sync/data` requires in its body; the server's own constant.
const DELETE_ALL_CONFIRM: &str = "delete all my data";

/// What `DELETE /account` requires in its body; the server's own constant.
const DELETE_ACCOUNT_CONFIRM: &str = "delete my account";

#[derive(Deserialize)]
struct DeleteAnswer {
    deleted: u64,
}

/// The part of the MCP server's protected-resource metadata the app shows.
#[derive(Deserialize)]
struct McpMetadata {
    resource: String,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: String,
}

/// The API at `base`, called as this device. Built only through
/// [`Api::new`], which refuses a request the server could never accept.
pub struct Api {
    base: String,
    http: reqwest::Client,
    tokens: Arc<dyn AccessTokenSource>,
    /// The app's `DeviceId` — the value it writes into `owner_device_id`.
    device_id: String,
}

impl Api {
    /// Refuses an empty device id: the API answers every upload without one
    /// with `400`, so the queue could never drain.
    pub fn new(
        base: impl Into<String>,
        http: reqwest::Client,
        tokens: Arc<dyn AccessTokenSource>,
        device_id: impl Into<String>,
    ) -> Result<Self, String> {
        let device_id = device_id.into().trim().to_string();
        if device_id.is_empty() {
            return Err("sync needs this device's id, and it is empty".to_string());
        }
        Ok(Self {
            base: base.into().trim_end_matches('/').to_string(),
            http,
            tokens,
            device_id,
        })
    }

    /// `GET /sync/token`: what the SDK needs to open its stream.
    pub async fn powersync_token(&self) -> Result<ServiceToken, ApiError> {
        let url = self.url("/sync/token");
        let body = self.send(|| self.http.get(url.as_str())).await?;
        let parsed: TokenBody = parse(&body)?;
        Ok(ServiceToken {
            endpoint: parsed.endpoint,
            token: parsed.token,
        })
    }

    /// `GET /sync/status`: whether the account already holds data.
    pub async fn status(&self) -> Result<AccountStatus, ApiError> {
        let url = self.url("/sync/status");
        let body = self.send(|| self.http.get(url.as_str())).await?;
        parse(&body)
    }

    /// `POST /sync/upload`: one result per op, in op order. A response with a
    /// different number of results than ops is an error, never a guess at
    /// which op a result belongs to.
    pub async fn upload(
        &self,
        client_id: &str,
        ops: &[UploadOp],
    ) -> Result<Vec<OpResult>, ApiError> {
        let url = self.url("/sync/upload");
        let payload = serde_json::to_vec(&UploadBody { ops })
            .map_err(|e| ApiError::Retryable(format!("could not encode the upload: {e}")))?;
        let body = self
            .send(|| {
                self.http
                    .post(url.as_str())
                    .header(PROTOCOL_HEADER, PROTOCOL.to_string())
                    .header(DEVICE_HEADER, self.device_id.as_str())
                    .header(CLIENT_HEADER, client_id)
                    .header(CONTENT_TYPE, "application/json")
                    .timeout(UPLOAD_TIMEOUT)
                    .body(payload.clone())
            })
            .await?;
        let answer: UploadAnswer = parse(&body)?;
        if answer.results.len() != ops.len() {
            return Err(ApiError::Retryable(format!(
                "the server answered {} results for {} operations",
                answer.results.len(),
                ops.len()
            )));
        }
        Ok(answer.results)
    }

    /// `GET /sync/history?table=…&rowId=…`, newest first.
    pub async fn history(&self, table: &str, row_id: &str) -> Result<Vec<ChangeRecord>, ApiError> {
        let url = Url::parse_with_params(
            &self.url("/sync/history"),
            [("table", table), ("rowId", row_id)],
        )
        .map_err(|e| ApiError::Retryable(format!("invalid API address: {e}")))?;
        let body = self.send(|| self.http.get(url.clone())).await?;
        let answer: HistoryAnswer = parse(&body)?;
        Ok(answer.changes)
    }

    /// `DELETE /sync/data`: deletes all of the account's synced data on the
    /// server — from every device. Returns the number of rows deleted.
    pub async fn delete_all_data(&self) -> Result<u64, ApiError> {
        let url = self.url("/sync/data");
        let payload = serde_json::to_vec(&serde_json::json!({ "confirm": DELETE_ALL_CONFIRM }))
            .map_err(|e| ApiError::Retryable(format!("could not encode the request: {e}")))?;
        let body = self
            .send(|| {
                self.http
                    .delete(url.as_str())
                    .header(CONTENT_TYPE, "application/json")
                    .body(payload.clone())
            })
            .await?;
        Ok(parse::<DeleteAnswer>(&body)?.deleted)
    }

    /// `DELETE /account`: deletes the whole account on the server — its
    /// data, its keys and its sign-in. Returns the number of synced rows
    /// deleted.
    pub async fn delete_account(&self) -> Result<u64, ApiError> {
        let url = self.url("/account");
        let payload = serde_json::to_vec(&serde_json::json!({ "confirm": DELETE_ACCOUNT_CONFIRM }))
            .map_err(|e| ApiError::Retryable(format!("could not encode the request: {e}")))?;
        let body = self
            .send(|| {
                self.http
                    .delete(url.as_str())
                    .header(CONTENT_TYPE, "application/json")
                    .body(payload.clone())
            })
            .await?;
        Ok(parse::<DeleteAnswer>(&body)?.deleted)
    }

    /// `GET /.well-known/oauth-protected-resource/mcp`: the MCP server's
    /// address, exactly as the server announces it. `None` when the server
    /// answers `404`, which it does with MCP switched off.
    pub async fn mcp_resource(&self) -> Result<Option<String>, ApiError> {
        let url = self.url("/.well-known/oauth-protected-resource/mcp");
        match self.send(|| self.http.get(&url)).await {
            Ok(body) => Ok(Some(parse::<McpMetadata>(&body)?.resource)),
            Err(ApiError::Refused(404, _)) => Ok(None),
            Err(err) => Err(err),
        }
    }

    /// One request to `/integrations/*`, `/account/api-keys` or
    /// `/account/share-links`, for the frontend: storing, checking and
    /// removing a Linear or GitHub token kept in the account, the service's
    /// answers through the server, and the account's API keys and share
    /// links. `path` must be one of those (`account_path`),
    /// `method` one those routes take; a `body` goes as JSON. The answer's
    /// body as it came.
    pub async fn integrations(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<String, ApiError> {
        let method = match method {
            "GET" => reqwest::Method::GET,
            "POST" => reqwest::Method::POST,
            "PUT" => reqwest::Method::PUT,
            "DELETE" => reqwest::Method::DELETE,
            other => {
                return Err(ApiError::Refused(
                    400,
                    format!("{other} is not a method the integrations take"),
                ))
            }
        };
        // only ever the integrations and the account's API keys: the
        // frontend must not reach the sync routes this way, past the
        // controller
        if !account_path(path) {
            return Err(ApiError::Refused(
                400,
                format!("{path} is not an account path"),
            ));
        }
        // the account itself is only ever read here: its capabilities
        if path == "/account" && method != reqwest::Method::GET {
            return Err(ApiError::Refused(
                400,
                format!("{method} is not a method /account takes"),
            ));
        }
        let url = self.url(path);
        self.send(|| {
            let request = self.http.request(method.clone(), url.as_str());
            match &body {
                Some(body) => request
                    .header(CONTENT_TYPE, "application/json")
                    .body(body.clone()),
                None => request,
            }
        })
        .await
    }

    /// The address every request goes to, as configured.
    pub fn base(&self) -> &str {
        &self.base
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    /// Sends the request `build` makes with a bearer token; on `401`, forces
    /// one refresh of that very token and sends it once more. The body of a
    /// `2xx` answer, or the error the status means.
    async fn send(&self, build: impl Fn() -> RequestBuilder) -> Result<String, ApiError> {
        let token = self.token(false, None).await?;
        let mut response = attempt(build(), &token).await?;
        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            let fresh = self.token(true, Some(&token)).await?;
            response = attempt(build(), &fresh).await?;
        }
        let status = response.status().as_u16();
        let body = response
            .text()
            .await
            .map_err(|e| ApiError::Retryable(format!("reading the answer failed: {e}")))?;
        classify(status, body)
    }

    async fn token(&self, force: bool, rejected: Option<&str>) -> Result<String, ApiError> {
        self.tokens
            .access_token(force, rejected)
            .await
            .map_err(|err| match err {
                // Transient: the sign-in server or the credential store may
                // well answer next time.
                AuthError::Network(m) => ApiError::Retryable(m),
                AuthError::Storage(m) => ApiError::Retryable(m),
                _ => ApiError::Unauthorized,
            })
    }
}

async fn attempt(request: RequestBuilder, token: &str) -> Result<reqwest::Response, ApiError> {
    request
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| ApiError::Retryable(e.to_string()))
}

/// Sorts a final status into success or the error the caller acts on.
fn classify(status: u16, body: String) -> Result<String, ApiError> {
    match status {
        200..=299 => Ok(body),
        401 => Err(ApiError::Unauthorized),
        426 => Err(ApiError::UpgradeRequired),
        429 => Err(ApiError::Retryable(format!(
            "too many requests: {}",
            message(&body)
        ))),
        400..=499 => Err(ApiError::Refused(status, message(&body))),
        // 5xx — including the 503 the API answers while the sign-in server
        // is unreachable — and anything else unexpected.
        _ => Err(ApiError::Retryable(format!("{status}: {}", message(&body)))),
    }
}

/// The API's `{"error": "…"}` message, or an excerpt of whatever came back.
fn message(body: &str) -> String {
    match serde_json::from_str::<ErrorBody>(body) {
        Ok(parsed) => parsed.error,
        Err(_) => body.chars().take(BODY_EXCERPT).collect(),
    }
}

/// A `2xx` body that is not what the API sends — a captive portal's login
/// page, a proxy's error — is not an answer to act on. Retry later.
fn parse<T: for<'de> Deserialize<'de>>(body: &str) -> Result<T, ApiError> {
    serde_json::from_str(body).map_err(|e| {
        let excerpt: String = body.chars().take(BODY_EXCERPT).collect();
        ApiError::Retryable(format!("unexpected answer ({e}): {excerpt}"))
    })
}

/// True for a path under `/integrations/`, for `/account` itself, for
/// `/account/api-keys` and `/account/share-links`, and for one item below
/// either: the only routes the frontend may reach through `integrations`.
///
/// Only letters, digits, `-`, `_`, `.` and `/`, and no `.` or `..` segment:
/// the URL parser would turn `%2e%2e` or a `\` into a step up, past these
/// routes to the sync ones.
fn account_path(path: &str) -> bool {
    let plain = path
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'));
    if !plain || path.split('/').any(|segment| matches!(segment, "." | "..")) {
        return false;
    }
    if let Some(under) = path.strip_prefix("/integrations/") {
        return !under.is_empty();
    }
    // the account's capabilities and its upgrade and manage links
    if path == "/account" {
        return true;
    }
    ["/account/api-keys", "/account/share-links"]
        .iter()
        .any(|list| match path.strip_prefix(list) {
            Some("") => true,
            Some(rest) => rest
                .strip_prefix('/')
                .is_some_and(|id| !id.is_empty() && !id.contains('/')),
            None => false,
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::test_support::{FakeTokens, MockApi, Reply};
    use serde_json::json;

    fn api(mock: &MockApi, tokens: Arc<FakeTokens>) -> Api {
        Api::new(
            format!("{}/", mock.base),
            reqwest::Client::new(),
            tokens,
            "device-1",
        )
        .unwrap()
    }

    fn sample_op(op_id: i64) -> UploadOp {
        UploadOp {
            op_id,
            op: "PATCH".into(),
            table: "workspaces".into(),
            id: format!("w{op_id}"),
            data: Some(json!({ "name": "x" }).as_object().unwrap().clone()),
            metadata: None,
        }
    }

    #[test]
    fn an_upload_op_serialises_exactly_as_protocol_1_says() {
        let op = UploadOp {
            op_id: 7,
            op: "PUT".into(),
            table: "tasks".into(),
            id: "t1".into(),
            data: Some(json!({ "title": "a" }).as_object().unwrap().clone()),
            metadata: Some("backfill".into()),
        };
        assert_eq!(
            serde_json::to_value(&op).unwrap(),
            json!({ "opId": 7, "op": "PUT", "table": "tasks", "id": "t1",
                    "data": { "title": "a" }, "metadata": "backfill" })
        );
        let delete = UploadOp {
            op: "DELETE".into(),
            data: None,
            metadata: None,
            ..op
        };
        assert_eq!(
            serde_json::to_value(&delete).unwrap(),
            json!({ "opId": 7, "op": "DELETE", "table": "tasks", "id": "t1",
                    "data": null, "metadata": null })
        );
    }

    #[test]
    fn op_results_parse_every_status_the_api_sends() {
        let parsed: Vec<OpResult> = serde_json::from_value(json!([
            { "status": "applied" },
            { "status": "ignored", "reason": "no such row" },
            { "status": "rejected", "code": 409, "reason": "duplicate" },
        ]))
        .unwrap();
        assert_eq!(
            parsed,
            vec![
                OpResult::Applied,
                OpResult::Ignored {
                    reason: "no such row".into()
                },
                OpResult::Rejected {
                    code: 409,
                    reason: "duplicate".into()
                },
            ]
        );
    }

    #[test]
    fn statuses_are_sorted_by_what_the_caller_should_do() {
        assert_eq!(classify(200, "ok".into()), Ok("ok".into()));
        assert_eq!(classify(401, String::new()), Err(ApiError::Unauthorized));
        assert_eq!(classify(426, String::new()), Err(ApiError::UpgradeRequired));
        assert!(matches!(
            classify(429, String::new()),
            Err(ApiError::Retryable(_))
        ));
        assert!(matches!(
            classify(500, String::new()),
            Err(ApiError::Retryable(_))
        ));
        assert!(matches!(
            classify(503, String::new()),
            Err(ApiError::Retryable(_))
        ));
        assert_eq!(
            classify(
                400,
                r#"{"error":"missing X-Sync-Device or X-Sync-Client header"}"#.into()
            ),
            Err(ApiError::Refused(
                400,
                "missing X-Sync-Device or X-Sync-Client header".into()
            ))
        );
        assert_eq!(
            classify(413, r#"{"error":"at most 500 ops per request"}"#.into()),
            Err(ApiError::Refused(413, "at most 500 ops per request".into()))
        );
        assert_eq!(
            classify(404, "nope".into()),
            Err(ApiError::Refused(404, "nope".into()))
        );
    }

    #[tokio::test]
    async fn powersync_token_reads_token_and_endpoint() {
        let mock = MockApi::start(vec![Reply::json(
            200,
            json!({ "token": "ps-token", "endpoint": "http://ps:8090", "expiresAt": 1_900_000_000 }),
        )]);
        let tokens = Arc::new(FakeTokens::new());
        let creds = api(&mock, tokens.clone()).powersync_token().await.unwrap();
        assert_eq!(creds.token, "ps-token");
        assert_eq!(creds.endpoint, "http://ps:8090");

        let requests = mock.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].method, "GET");
        assert_eq!(requests[0].path, "/sync/token");
        assert_eq!(requests[0].header("authorization"), Some("Bearer token-1"));
        assert_eq!(tokens.forced_count(), 0);
    }

    #[tokio::test]
    async fn powersync_token_refreshes_once_on_401_naming_the_refused_token() {
        let mock = MockApi::start(vec![
            Reply::json(401, json!({ "error": "invalid token" })),
            Reply::json(
                200,
                json!({ "token": "ps", "endpoint": "http://ps", "expiresAt": 1 }),
            ),
        ]);
        let tokens = Arc::new(FakeTokens::new());
        api(&mock, tokens.clone()).powersync_token().await.unwrap();

        assert_eq!(tokens.forced_count(), 1);
        assert_eq!(tokens.rejected(), vec![Some("token-1".to_string())]);
        let requests = mock.requests();
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[1].header("authorization"), Some("Bearer token-2"));
    }

    #[tokio::test]
    async fn a_second_401_is_unauthorized_without_a_third_attempt() {
        let mock = MockApi::start(vec![
            Reply::json(401, json!({ "error": "invalid token" })),
            Reply::json(401, json!({ "error": "invalid token" })),
            Reply::json(
                200,
                json!({ "token": "ps", "endpoint": "http://ps", "expiresAt": 1 }),
            ),
        ]);
        let tokens = Arc::new(FakeTokens::new());
        let err = api(&mock, tokens.clone())
            .powersync_token()
            .await
            .err()
            .unwrap();
        assert_eq!(err, ApiError::Unauthorized);
        assert_eq!(tokens.forced_count(), 1);
        assert_eq!(mock.requests().len(), 2);
    }

    #[tokio::test]
    async fn a_503_from_an_unreachable_sign_in_server_is_retryable() {
        let mock = MockApi::start(vec![Reply::json(
            503,
            json!({ "error": "the sign-in server is unreachable" }),
        )]);
        let err = api(&mock, Arc::new(FakeTokens::new()))
            .status()
            .await
            .err()
            .unwrap();
        assert!(
            matches!(err, ApiError::Retryable(ref m) if m.contains("unreachable")),
            "{err:?}"
        );
    }

    #[tokio::test]
    async fn no_token_to_be_had_is_unauthorized_and_sends_nothing() {
        let mock = MockApi::start(vec![]);
        let tokens = Arc::new(FakeTokens::failing(AuthError::NotSignedIn));
        let err = api(&mock, tokens).status().await.err().unwrap();
        assert_eq!(err, ApiError::Unauthorized);
        assert!(mock.requests().is_empty());
    }

    #[tokio::test]
    async fn a_network_failure_fetching_a_token_is_retryable() {
        let mock = MockApi::start(vec![]);
        let tokens = Arc::new(FakeTokens::failing(AuthError::Network("offline".into())));
        let err = api(&mock, tokens).status().await.err().unwrap();
        assert_eq!(err, ApiError::Retryable("offline".into()));
    }

    #[tokio::test]
    async fn an_unreachable_api_is_retryable() {
        // Bind and drop a listener: nothing is listening on that port now.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let api = Api::new(
            format!("http://127.0.0.1:{port}"),
            reqwest::Client::new(),
            Arc::new(FakeTokens::new()),
            "device-1",
        )
        .unwrap();
        assert!(matches!(api.status().await, Err(ApiError::Retryable(_))));
    }

    #[test]
    fn an_empty_device_id_is_refused() {
        for empty in ["", "   "] {
            let err = Api::new(
                "http://127.0.0.1:1",
                reqwest::Client::new(),
                Arc::new(FakeTokens::new()),
                empty,
            )
            .err()
            .expect("an empty device id must be refused");
            assert!(err.contains("device"), "{err}");
        }
    }

    #[tokio::test]
    async fn a_captive_portal_page_is_retryable_not_an_answer() {
        let mock = MockApi::start(vec![Reply::raw(
            200,
            "<html>Please log in to the WiFi</html>",
        )]);
        let err = api(&mock, Arc::new(FakeTokens::new()))
            .status()
            .await
            .err()
            .unwrap();
        assert!(matches!(err, ApiError::Retryable(_)), "{err:?}");
    }

    #[tokio::test]
    async fn status_reads_has_data_and_rows() {
        let mock = MockApi::start(vec![Reply::json(
            200,
            json!({ "hasData": true, "rows": 42, "minProtocol": 4, "protocol": 6 }),
        )]);
        let status = api(&mock, Arc::new(FakeTokens::new()))
            .status()
            .await
            .unwrap();
        assert_eq!(
            status,
            AccountStatus {
                has_data: true,
                rows: 42,
                min_protocol: Some(4),
                protocol: Some(6),
            }
        );
        assert!(status.takes(4) && status.takes(6));
        assert!(!status.takes(3) && !status.takes(7));
        assert_eq!(mock.requests()[0].path, "/sync/status");
    }

    #[test]
    fn a_server_that_names_no_protocol_range_takes_none() {
        let status: AccountStatus =
            serde_json::from_value(json!({ "hasData": false, "rows": 0 })).unwrap();
        assert!(!status.takes(PROTOCOL));
    }

    #[tokio::test]
    async fn upload_sends_the_protocol_headers_and_the_ops() {
        let mock = MockApi::start(vec![Reply::ApplyAll]);
        let ops = vec![sample_op(3), sample_op(4)];
        let results = api(&mock, Arc::new(FakeTokens::new()))
            .upload("client-9", &ops)
            .await
            .unwrap();
        assert_eq!(results, vec![OpResult::Applied, OpResult::Applied]);

        let request = &mock.requests()[0];
        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/sync/upload");
        assert_eq!(
            request.header("x-sync-protocol"),
            Some(PROTOCOL.to_string().as_str())
        );
        assert_eq!(request.header("x-sync-device"), Some("device-1"));
        assert_eq!(request.header("x-sync-client"), Some("client-9"));
        assert_eq!(request.header("content-type"), Some("application/json"));
        assert_eq!(request.header("authorization"), Some("Bearer token-1"));
        assert_eq!(
            request.body_json(),
            json!({ "ops": serde_json::to_value(&ops).unwrap() })
        );
    }

    #[tokio::test]
    async fn upload_426_is_upgrade_required() {
        let mock = MockApi::start(vec![Reply::json(
            426,
            json!({ "error": "unsupported sync protocol; update the app" }),
        )]);
        let err = api(&mock, Arc::new(FakeTokens::new()))
            .upload("c", &[sample_op(1)])
            .await
            .err()
            .unwrap();
        assert_eq!(err, ApiError::UpgradeRequired);
    }

    #[tokio::test]
    async fn upload_with_fewer_results_than_ops_is_retryable() {
        let mock = MockApi::start(vec![Reply::json(
            200,
            json!({ "results": [{ "status": "applied" }] }),
        )]);
        let err = api(&mock, Arc::new(FakeTokens::new()))
            .upload("c", &[sample_op(1), sample_op(2)])
            .await
            .err()
            .unwrap();
        assert!(
            matches!(err, ApiError::Retryable(ref m) if m.contains("1 results for 2")),
            "{err:?}"
        );
    }

    #[tokio::test]
    async fn history_asks_for_the_row_and_reads_the_changes() {
        let mock = MockApi::start(vec![Reply::json(
            200,
            json!({ "changes": [{
                "seq": 12, "deviceId": "d2", "operation": "PATCH", "status": "applied",
                "changed": { "title": "new" }, "previous": { "title": "old" },
                "clientTime": "2026-09-01T10:00:00.000Z", "appliedAt": "2026-09-01T10:00:01Z"
            }]}),
        )]);
        let changes = api(&mock, Arc::new(FakeTokens::new()))
            .history("tasks", "a b&c")
            .await
            .unwrap();
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].seq, 12);
        assert_eq!(changes[0].device_id, "d2");
        assert_eq!(changes[0].previous, Some(json!({ "title": "old" })));
        assert_eq!(
            changes[0].client_time.as_deref(),
            Some("2026-09-01T10:00:00.000Z")
        );
        assert_eq!(
            mock.requests()[0].path,
            "/sync/history?table=tasks&rowId=a+b%26c"
        );
    }
    #[tokio::test]
    async fn mcp_resource_reads_the_metadata_document() {
        let mock = MockApi::start(vec![Reply::json(
            200,
            json!({ "resource": "https://api.example.test/mcp", "authorization_servers": [] }),
        )]);
        let resource = api(&mock, Arc::new(FakeTokens::new()))
            .mcp_resource()
            .await
            .unwrap();
        assert_eq!(resource.as_deref(), Some("https://api.example.test/mcp"));
        assert_eq!(
            mock.requests()[0].path,
            "/.well-known/oauth-protected-resource/mcp"
        );
    }

    #[tokio::test]
    async fn mcp_resource_is_none_when_the_server_has_no_mcp() {
        let mock = MockApi::start(vec![Reply::json(404, json!({ "error": "not found" }))]);
        let resource = api(&mock, Arc::new(FakeTokens::new()))
            .mcp_resource()
            .await
            .unwrap();
        assert_eq!(resource, None);
    }

    #[tokio::test]
    async fn integrations_sends_the_request_and_returns_the_answer_as_it_came() {
        let mock = MockApi::start(vec![Reply::json(200, json!({ "name": "Ada" }))]);
        let answer = api(&mock, Arc::new(FakeTokens::new()))
            .integrations(
                "PUT",
                "/integrations/linear/key",
                Some(r#"{"key":"lin_api_x"}"#.into()),
            )
            .await
            .unwrap();
        assert_eq!(answer, r#"{"name":"Ada"}"#);
        let request = &mock.requests()[0];
        assert_eq!(request.method, "PUT");
        assert_eq!(request.path, "/integrations/linear/key");
        assert_eq!(request.header("content-type"), Some("application/json"));
        assert_eq!(request.body, r#"{"key":"lin_api_x"}"#);
    }

    #[tokio::test]
    async fn integrations_refuses_a_path_outside_the_integrations() {
        let mock = MockApi::start(vec![]);
        let api = api(&mock, Arc::new(FakeTokens::new()));
        for path in [
            "/sync/data",
            "/integrations/",
            "/integrations/../sync/data",
            "/integrations/linear key",
            "/integrations/%2e%2e/sync/token",
            "/integrations/%2E%2E/sync/upload",
            "/integrations/.%2e/sync/data",
            "/integrations/linear/..",
            "/integrations/./linear",
            "/integrations/..\\sync\\data",
            "/integrations/linear?x=1",
            "/integrations/linear#x",
        ] {
            let err = api.integrations("GET", path, None).await.unwrap_err();
            assert!(matches!(err, ApiError::Refused(400, _)), "{path}: {err:?}");
        }
        let err = api
            .integrations("PATCH", "/integrations/linear", None)
            .await
            .unwrap_err();
        assert!(matches!(err, ApiError::Refused(400, _)), "{err:?}");
        assert!(mock.requests().is_empty());
    }

    #[tokio::test]
    async fn the_api_keys_paths_are_allowed() {
        let replies = (0..3).map(|_| Reply::json(200, json!({}))).collect();
        let mock = MockApi::start(replies);
        let api = api(&mock, Arc::new(FakeTokens::new()));
        for (method, path) in [
            ("GET", "/account/api-keys"),
            ("POST", "/account/api-keys"),
            ("DELETE", "/account/api-keys/3f2c9a"),
        ] {
            api.integrations(method, path, None)
                .await
                .unwrap_or_else(|err| panic!("{method} {path}: {err:?}"));
        }
        let paths: Vec<_> = mock.requests().iter().map(|r| r.path.clone()).collect();
        assert_eq!(
            paths,
            [
                "/account/api-keys",
                "/account/api-keys",
                "/account/api-keys/3f2c9a"
            ]
        );
    }

    #[tokio::test]
    async fn the_share_links_paths_are_allowed() {
        let replies = (0..3).map(|_| Reply::json(200, json!({}))).collect();
        let mock = MockApi::start(replies);
        let api = api(&mock, Arc::new(FakeTokens::new()));
        for (method, path) in [
            ("GET", "/account/share-links"),
            ("PUT", "/account/share-links/client-1"),
            ("DELETE", "/account/share-links/client-1"),
        ] {
            api.integrations(method, path, None)
                .await
                .unwrap_or_else(|err| panic!("{method} {path}: {err:?}"));
        }
        assert_eq!(mock.requests().len(), 3);
    }

    #[tokio::test]
    async fn the_account_itself_is_allowed() {
        let mock = MockApi::start(vec![Reply::json(200, json!({ "capabilities": {} }))]);
        let api = api(&mock, Arc::new(FakeTokens::new()));
        api.integrations("GET", "/account", None)
            .await
            .expect("GET /account");
        assert_eq!(mock.requests().len(), 1);
    }

    #[tokio::test]
    async fn the_account_itself_is_only_read() {
        let mock = MockApi::start(vec![]);
        let api = api(&mock, Arc::new(FakeTokens::new()));
        for method in ["POST", "PUT", "DELETE"] {
            let err = api
                .integrations(method, "/account", None)
                .await
                .unwrap_err();
            assert!(
                matches!(err, ApiError::Refused(400, _)),
                "{method}: {err:?}"
            );
        }
        assert!(mock.requests().is_empty());
    }

    #[tokio::test]
    async fn other_account_paths_are_not() {
        let mock = MockApi::start(vec![]);
        let api = api(&mock, Arc::new(FakeTokens::new()));
        for path in [
            "/account/",
            "/accounts",
            "/account/x",
            "/account/api-keysX",
            "/account/api-keys/",
            "/account/api-keys/a/b",
            "/account/api-keys/..",
            "/account/api-keys/../../sync/data",
            "/account/share-linksX",
            "/account/share-links/",
            "/account/share-links/a/b",
            "/account/share-links/../../sync/data",
            "/account/share-links/%2e%2e",
            "/account/api-keys/%2F",
            "/share",
        ] {
            let err = api.integrations("GET", path, None).await.unwrap_err();
            assert!(matches!(err, ApiError::Refused(400, _)), "{path}: {err:?}");
        }
        assert!(mock.requests().is_empty());
    }

    #[tokio::test]
    async fn mcp_resource_fails_on_a_server_error() {
        let mock = MockApi::start(vec![Reply::json(500, json!({ "error": "boom" }))]);
        let err = api(&mock, Arc::new(FakeTokens::new()))
            .mcp_resource()
            .await
            .unwrap_err();
        assert!(matches!(err, ApiError::Retryable(_)), "{err:?}");
    }
}
