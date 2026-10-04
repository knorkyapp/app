//! The sync API's library surface. `main.rs` is a thin CLI over this;
//! `test_support` (behind the `test-support` feature) lets integration tests
//! and the two-device end-to-end test in another crate run this service
//! in-process.

pub mod app;
pub mod apply;
pub mod auth;
pub mod changelog;
pub mod config;
pub mod routes;
pub mod schema;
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
}

/// Connects to Postgres, runs pending migrations, loads the schema, and
/// serves until the process is asked to stop.
pub async fn serve(config: Config) -> Result<(), String> {
    let state = build_state(&config).await?;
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

    Ok(AppState {
        pool,
        columns: Arc::new(columns),
        verifier: Arc::new(verifier),
        signing_key: Arc::new(signing_key),
        powersync_public_url: config.powersync_public_url.clone(),
        powersync_audience: config.powersync_audience.clone(),
        trust_proxy_header: config.trust_proxy_header,
        cors_allowed_origins: config.cors_allowed_origins.clone(),
    })
}
