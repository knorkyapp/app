//! The router and its layers.
//!
//! - `tower_http::request_id` stamps every request with an `x-request-id`
//!   (a fresh UUID, or the caller's own value if it already sent one),
//!   propagated onto the response unchanged.
//! - `tower_http::trace` logs that request id alongside method, path,
//!   status and latency — never headers, so `Authorization` is never
//!   logged.
//! - A 4 MiB request body limit (`tower_http::limit`), applied to every
//!   route including `/health`.
//! - `PUT /internal/accounts/{sub}/capabilities` exists only when
//!   `CAPABILITIES_CLIENT_ID` is set; it is governed like the other routes.
//! - A request timeout: 120 s for `POST /sync/upload`, 30 s for everything
//!   else. Through Docker Desktop's port forwarding on Windows, a round trip
//!   to Postgres that takes ~0.05 ms in-compose takes ~55 ms, which turns a
//!   500-op upload into ~64 s, so upload alone gets the longer budget.
//! - `tower_governor`, keyed by peer IP: 30 requests/s, burst 120 (a
//!   reconnecting device drains its queued ops in bursts). `/health` is
//!   exempt — it's polled far more often than any one device syncs, by
//!   docker compose and by whoever is watching the service from outside.
//!   With `TRUST_PROXY_HEADER` on, keyed by the proxy-forwarded client
//!   address instead (`SmartIpKeyExtractor`), since behind a proxy every
//!   peer is the proxy. `/mcp` is exempt too: its own gate
//!   (`mcp::auth`, `ops::limits`) limits per user, because every Claude user's requests
//!   arrive from a few shared addresses. Its metadata routes are governed.
//!
//! - CORS (`tower_http::cors`), only for the origins `CORS_ALLOWED_ORIGINS`
//!   names — the web app's own address. Outermost, so a browser's preflight
//!   is answered before the rate limit counts it.
//!
//! Both `serve` and `test_support::spawn_app` must run this router through
//! `into_make_service_with_connect_info::<SocketAddr>()`: the governor's
//! default key extractor reads the peer IP from `ConnectInfo`, and without
//! it every request fails with "Unable to extract key".

use std::time::Duration;

use axum::extract::Request;
use axum::http::{header, HeaderName, HeaderValue, Method, StatusCode};
use axum::routing::{delete, get, post, put};
use axum::Router;
use tower_governor::governor::GovernorConfigBuilder;
use tower_governor::key_extractor::SmartIpKeyExtractor;
use tower_governor::GovernorLayer;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::timeout::TimeoutLayer;
use tower_http::trace::TraceLayer;
use tracing::Span;

use crate::routes::{
    account, account_data, account_delete, api_keys, guest_view, health, history, integrations,
    internal, project_share_links, share_links, share_view, status, sync_token, upload,
};
use crate::AppState;

/// The largest request body any route accepts.
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;

/// Sustained rate and burst capacity for the per-IP rate limit.
const RATE_LIMIT_PER_SECOND: u64 = 30;
const RATE_LIMIT_BURST: u32 = 120;

const UPLOAD_TIMEOUT: Duration = Duration::from_secs(120);
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);

/// The header `SetRequestIdLayer`/`PropagateRequestIdLayer` are configured
/// for below. `tower_http::request_id::X_REQUEST_ID` is the same value but
/// private to that crate, so `make_span` needs its own copy to read it back.
const REQUEST_ID_HEADER: &str = "x-request-id";

/// How long a browser may cache a preflight answer.
const CORS_MAX_AGE: Duration = Duration::from_secs(600);

/// CORS for exactly these origins, or none when the list is empty: what the
/// web app calls, with the headers the upload protocol sends.
fn cors(origins: &[String]) -> Option<CorsLayer> {
    if origins.is_empty() {
        return None;
    }
    let origins: Vec<HeaderValue> = origins
        .iter()
        .filter_map(|origin| HeaderValue::from_str(origin).ok())
        .collect();
    Some(
        CorsLayer::new()
            .allow_origin(AllowOrigin::list(origins))
            .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
            .allow_headers([
                header::AUTHORIZATION,
                header::CONTENT_TYPE,
                HeaderName::from_static("x-sync-protocol"),
                HeaderName::from_static("x-sync-device"),
                HeaderName::from_static("x-sync-client"),
            ])
            .max_age(CORS_MAX_AGE),
    )
}

pub fn router(state: AppState) -> Router {
    let mcp = crate::mcp::routes(&state);
    let (mcp_metadata, mcp_gated) = match mcp {
        Some(routes) => (routes.metadata, routes.gated),
        None => (Router::new(), Router::new()),
    };

    // Every route but upload: the default 30 s timeout.
    let other_routes = Router::new()
        .route("/account", get(account::account))
        .route(crate::rest::OPENAPI_PATH, get(crate::rest::openapi::serve))
        .route(
            "/account/api-keys",
            get(api_keys::list).post(api_keys::create),
        )
        .route("/account/api-keys/{id}", delete(api_keys::revoke))
        .route(
            "/account/share-links",
            get(share_links::list).post(share_links::create),
        )
        .route(
            "/account/share-links/{id}",
            put(share_links::update).delete(share_links::revoke),
        )
        .route("/share", get(share_view::view))
        .route(
            "/account/project-share-links",
            get(project_share_links::list).post(project_share_links::create),
        )
        .route(
            "/account/project-share-links/{id}",
            delete(project_share_links::revoke),
        )
        .route("/share/project", get(guest_view::view))
        .route("/share/project/tasks", post(guest_view::add))
        .route("/share/project/tasks/{id}", get(guest_view::details))
        .route("/share/project/tasks/{id}/done", put(guest_view::set_done))
        .route("/share/project/tasks/{id}/title", put(guest_view::rename))
        .route("/sync/status", get(status::status))
        .route("/sync/token", get(sync_token::token))
        .route("/sync/history", get(history::history))
        .route("/sync/data", delete(account_data::delete_all))
        .route("/.well-known/jwks.json", get(sync_token::jwks))
        .route("/integrations/{provider}", get(integrations::status))
        .route(
            "/integrations/{provider}/key",
            put(integrations::put_key).delete(integrations::delete_key),
        )
        .route(
            "/integrations/linear/graphql",
            post(integrations::linear::graphql),
        )
        .route(
            "/integrations/github/rest",
            post(integrations::github::rest),
        )
        .merge(mcp_metadata)
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            DEFAULT_TIMEOUT,
        ));

    // Only when a machine client is configured; otherwise the path is a 404.
    let internal_routes = if state.capabilities_client_id.is_some() {
        Router::new()
            .route(
                "/internal/accounts/{sub}/capabilities",
                put(internal::put_capabilities),
            )
            .layer(TimeoutLayer::with_status_code(
                StatusCode::REQUEST_TIMEOUT,
                DEFAULT_TIMEOUT,
            ))
    } else {
        Router::new()
    };

    // Only when Logto's Management API is configured; otherwise a 404.
    let account_delete_route = if state.logto_admin.is_some() {
        Router::new()
            .route("/account", delete(account_delete::delete_account))
            .layer(TimeoutLayer::with_status_code(
                StatusCode::REQUEST_TIMEOUT,
                DEFAULT_TIMEOUT,
            ))
    } else {
        Router::new()
    };

    // The AI chat's requests: one model answer can take longer than 30 s.
    let ai_route = Router::new()
        .route(
            "/integrations/ai/{provider}",
            post(integrations::ai::forward),
        )
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            integrations::ai::AI_TIMEOUT + Duration::from_secs(5),
        ));

    // Upload alone: the 120 s timeout its slower round trips need (see the
    // module docs above).
    let upload_route = Router::new()
        .route("/sync/upload", post(upload::upload))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            UPLOAD_TIMEOUT,
        ));

    // Both, rate-limited together — everything except `/health`. The two
    // key extractors are different types, hence a layer per branch.
    let governed = other_routes
        .merge(upload_route)
        .merge(ai_route)
        .merge(internal_routes)
        .merge(account_delete_route);
    let mut limit = GovernorConfigBuilder::default();
    limit
        .period(Duration::from_nanos(1_000_000_000 / RATE_LIMIT_PER_SECOND))
        .burst_size(RATE_LIMIT_BURST);
    const NON_ZERO: &str = "the rate limit's period and burst size are both non-zero";
    let governed = if state.trust_proxy_header {
        governed.layer(GovernorLayer::new(
            limit
                .key_extractor(SmartIpKeyExtractor)
                .finish()
                .expect(NON_ZERO),
        ))
    } else {
        governed.layer(GovernorLayer::new(limit.finish().expect(NON_ZERO)))
    };

    // `/mcp`: outside the per-IP limit, since every Claude user arrives from
    // a few shared addresses; its own gate limits per user instead.
    let mcp_route = mcp_gated.layer(TimeoutLayer::with_status_code(
        StatusCode::REQUEST_TIMEOUT,
        DEFAULT_TIMEOUT,
    ));

    // `/api/v1`: outside the per-IP limit too; its gate limits per user and
    // counts bad keys per address.
    let rest_routes = crate::rest::routes(&state).layer(TimeoutLayer::with_status_code(
        StatusCode::REQUEST_TIMEOUT,
        DEFAULT_TIMEOUT,
    ));

    let cors = cors(&state.cors_allowed_origins);
    let router = Router::new()
        .route("/health", get(health::health))
        .merge(mcp_route)
        .merge(rest_routes)
        .merge(governed)
        .layer(RequestBodyLimitLayer::new(MAX_BODY_BYTES))
        // Propagate first (innermost): by the time a response reaches this
        // layer, `SetRequestIdLayer` (outermost, below) has already stamped
        // the request, so the id it copies onto the response is always the
        // one this same request carried.
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(TraceLayer::new_for_http().make_span_with(make_span))
        // Outermost: assigns the id (or keeps the caller's own) before
        // anything else — including `make_span` above — sees the request.
        .layer(SetRequestIdLayer::x_request_id(MakeRequestUuid))
        .with_state(state);
    match cors {
        Some(layer) => router.layer(layer),
        None => router,
    }
}

/// One span per request: method, path and the request id `SetRequestIdLayer`
/// has already stamped onto it — never headers in general, so
/// `Authorization` is never logged.
fn make_span(request: &Request) -> Span {
    let request_id = request
        .headers()
        .get(REQUEST_ID_HEADER)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    tracing::info_span!(
        "request",
        method = %request.method(),
        path = %request.uri().path(),
        request_id,
    )
}
