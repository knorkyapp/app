//! The sync API's library surface. `main.rs` is a thin CLI over this;
//! `test_support` (behind the `test-support` feature) lets integration tests
//! and the two-device end-to-end test in another crate run this service
//! in-process.

pub mod api_keys;
pub mod app;
pub mod apply;
pub mod auth;
pub mod capabilities;
pub mod changelog;
pub mod config;
pub mod integration_keys;
pub mod logto_admin;
pub mod mcp;
pub mod ops;
pub mod project_share_links;
pub mod rest;
pub mod routes;
pub mod schema;
pub mod sealed;
pub mod share_links;
pub mod task_types;
pub mod token;

#[cfg(feature = "test-support")]
pub mod test_support;

use std::net::SocketAddr;
use std::sync::Arc;

use sqlx::PgPool;

pub use config::Config;

/// Shared state for every handler.
#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub columns: Arc<schema::Columns>,
    pub verifier: Arc<auth::oidc::Verifier>,
    /// Signs and publishes the PowerSync tokens `routes::sync_token` hands
    /// out.
    pub signing_key: Arc<token::SigningKey>,
    /// The PowerSync endpoint returned to clients in `GET /sync/token`.
    pub powersync_public_url: String,
    /// The `aud` claim minted PowerSync tokens carry.
    pub powersync_audience: String,
    /// Rate-limit by the proxy-forwarded client address; see
    /// `Config::trust_proxy_header`.
    pub trust_proxy_header: bool,
    /// Web origins a browser may call the API from; see
    /// `Config::cors_allowed_origins`.
    pub cors_allowed_origins: Vec<String>,
    /// Seals the API keys users store; `None` when `INTEGRATION_KEY_SECRET`
    /// is unset.
    pub sealer: Option<Arc<sealed::KeySealer>>,
    /// Where `routes::integrations` forwards Linear requests.
    pub linear_api_url: String,
    /// Where `routes::integrations` forwards GitHub requests.
    pub github_api_url: String,
    /// Where `routes::integrations::ai` forwards the AI chat's requests.
    pub ai_api_urls: config::AiApiUrls,
    /// The client those requests go out on.
    pub http: reqwest::Client,
    /// How many of them one user may have in flight, to either service.
    pub integration_slots: routes::user_slots::UserSlots,
    /// How many AI chat requests one user may have in flight.
    pub ai_slots: routes::user_slots::UserSlots,
    /// The Logto issuer, named in the MCP protected-resource metadata.
    pub oidc_issuer: String,
    /// The per-user and bad-credential rate limits of `/mcp` and `/api/v1`.
    pub limits: Arc<ops::limits::Limits>,
    /// The MCP endpoint's state; `None` when `MCP_RESOURCE` is unset.
    pub mcp: Option<Arc<mcp::McpState>>,
    /// What an account has until capabilities are set for it.
    pub default_capabilities: Arc<capabilities::Capabilities>,
    /// The machine-to-machine app allowed to set capabilities; `None` when
    /// `CAPABILITIES_CLIENT_ID` is unset.
    pub capabilities_client_id: Option<String>,
    /// The REST API's public address, `API_RESOURCE` + `/api/v1`, for the
    /// key list to show; `None` when `API_RESOURCE` is not an http(s) URL.
    pub rest_api_url: Option<String>,
    /// Sent in `GET /account` when set; see `Config::account_upgrade_url`.
    pub account_upgrade_url: Option<String>,
    /// Sent in `GET /account` when set; see `Config::account_manage_url`.
    pub account_manage_url: Option<String>,
    /// Deletes users from Logto; `None` when `LOGTO_ADMIN_CLIENT_ID` is
    /// unset, and then accounts cannot be deleted.
    pub logto_admin: Option<Arc<logto_admin::LogtoAdmin>>,
}

/// Connects to Postgres, runs pending migrations, loads the schema, and
/// serves until the process is asked to stop.
pub async fn serve(config: Config) -> Result<(), String> {
    let state = build_state(&config).await?;
    ops::background::spawn(
        state.pool.clone(),
        state.columns.clone(),
        state.default_capabilities.clone(),
        state.limits.clone(),
    );
    let router = app::router(state);

    let listener = tokio::net::TcpListener::bind(&config.bind)
        .await
        .map_err(|err| format!("failed to bind {}: {err}", config.bind))?;

    tracing::info!(bind = %config.bind, "listening");

    // `tower_governor`'s default key extractor reads the peer IP from
    // `ConnectInfo`, which only axum's connect-info-aware `MakeService`
    // supplies.
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .map_err(|err| format!("server error: {err}"))
}

/// Connects to Postgres, runs pending migrations, loads the schema, and
/// builds the OIDC verifier. Shared by `serve` and, behind the
/// `test-support` feature, `test_support::spawn_app` — so the two never
/// drift apart on how the app is wired together.
async fn build_state(config: &Config) -> Result<AppState, String> {
    let pool = PgPool::connect(&config.database_url)
        .await
        .map_err(|err| format!("failed to connect to the database: {err}"))?;

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .map_err(|err| format!("failed to run migrations: {err}"))?;

    let columns = schema::load(&pool)
        .await
        .map_err(|err| format!("failed to load the schema: {err}"))?;

    let verifier = auth::oidc::Verifier::new(
        config.oidc_issuer.clone(),
        config.api_resource.clone(),
        config.oidc_fetch_base.clone(),
        auth::oidc::default_http_client(),
    );

    let signing_key = token::SigningKey::from_base64_pem(&config.signing_key_pem)
        .map_err(|err| format!("SYNC_SIGNING_KEY: {err}"))?;

    // Checked at startup like the signing key: a malformed secret should stop
    // the deploy, not surface as a 500 the first time someone saves a key.
    let sealer = match &config.integration_key_secret {
        None => {
            tracing::warn!(
                "INTEGRATION_KEY_SECRET is not set: the web app cannot store integration keys"
            );
            None
        }
        Some(secret) => Some(Arc::new(
            sealed::KeySealer::from_base64(secret)
                .map_err(|err| format!("INTEGRATION_KEY_SECRET: {err}"))?,
        )),
    };

    let mcp = match &config.mcp_resource {
        Some(resource) => Some(Arc::new(mcp::McpState {
            verifier: auth::oidc::Verifier::new(
                config.oidc_issuer.clone(),
                resource.clone(),
                config.oidc_fetch_base.clone(),
                auth::oidc::default_http_client(),
            ),
            metadata_url: mcp::metadata_url_for(resource),
            resource: resource.clone(),
            openai_apps_challenge: config.openai_apps_challenge.clone(),
        })),
        None => {
            tracing::info!("MCP_RESOURCE is not set: the MCP endpoint for AI assistants is off");
            None
        }
    };

    let logto_admin = match &config.logto_admin {
        Some(admin) => Some(Arc::new(logto_admin::LogtoAdmin::new(admin.clone())?)),
        None => {
            tracing::info!("LOGTO_ADMIN_CLIENT_ID is not set: people cannot delete their account");
            None
        }
    };

    if config.capabilities_client_id.is_none() {
        tracing::info!("CAPABILITIES_CLIENT_ID is not set: account capabilities cannot be changed");
    }

    Ok(AppState {
        pool,
        columns: Arc::new(columns),
        verifier: Arc::new(verifier),
        signing_key: Arc::new(signing_key),
        powersync_public_url: config.powersync_public_url.clone(),
        powersync_audience: config.powersync_audience.clone(),
        trust_proxy_header: config.trust_proxy_header,
        cors_allowed_origins: config.cors_allowed_origins.clone(),
        sealer,
        linear_api_url: config.linear_api_url.clone(),
        github_api_url: config.github_api_url.clone(),
        ai_api_urls: config.ai_api_urls.clone(),
        http: integrations_client()?,
        integration_slots: routes::user_slots::UserSlots::new(INTEGRATION_REQUESTS_PER_USER),
        ai_slots: routes::user_slots::UserSlots::new(AI_REQUESTS_PER_USER),
        oidc_issuer: config.oidc_issuer.clone(),
        limits: Arc::new(ops::limits::Limits::new()),
        mcp,
        default_capabilities: Arc::new(config.default_capabilities.clone()),
        capabilities_client_id: config.capabilities_client_id.clone(),
        rest_api_url: rest_api_url(&config.api_resource),
        account_upgrade_url: config.account_upgrade_url.clone(),
        account_manage_url: config.account_manage_url.clone(),
        logto_admin,
    })
}

/// `resource` + `/api/v1` when `resource` is an http(s) URL: the server's
/// own public address, since the sign-in tokens name it as their audience.
fn rest_api_url(resource: &str) -> Option<String> {
    let url = reqwest::Url::parse(resource).ok()?;
    matches!(url.scheme(), "http" | "https")
        .then(|| format!("{}/api/v1", resource.trim_end_matches('/')))
}

/// Forwarded requests one user may have in flight, Linear and GitHub
/// together: the issue panel sends one or two at a time, an import fills
/// links one after another, and GitHub's `resolve` asks each repository.
const INTEGRATION_REQUESTS_PER_USER: usize = 4;

/// AI chat requests one user may have in flight: the chat sends one at a
/// time; a second window or device may send another.
const AI_REQUESTS_PER_USER: usize = 2;

/// How long a forwarded request to an outside service may take.
const INTEGRATION_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

/// The client integration requests go out on. Follows no redirect: the
/// request carries the user's key, and a redirect would hand it to wherever
/// the answer points.
fn integrations_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(INTEGRATION_TIMEOUT)
        .build()
        .map_err(|err| format!("failed to build the integrations HTTP client: {err}"))
}
