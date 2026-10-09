//! The Tauri commands the frontend calls to sign in and out.
//!
//! All async, so the credential store and the network never block the main
//! thread — a keychain read can prompt, and a prompt on the main thread
//! freezes the window.

use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, State};
use tauri_plugin_http::reqwest;

use super::access::LogtoTokens;
use super::discovery::Discovery;
use super::flow::{self, Config, FirstScreen, TokenResponse};
use super::loopback::Listener;
use super::pkce::{self, Pkce};
use super::session::{KeyringStore, Session, SessionStore, SessionView};
use super::{AuthError, IdClaims};

/// How long the loopback listener waits for the browser. Long enough to read
/// an emailed six-digit code, short enough that a forgotten window does not
/// hold a port open forever.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

/// Managed state. One session store, and one token cache, for the whole app.
///
/// `tokens` is shared with the sync connector: both this module's
/// commands and `LogtoTokens`'s own background refreshes take the *same*
/// underlying lock (`tokens.refresh_lock()`) around their token-endpoint and
/// credential-store work, so a foreground sign-out cannot race a background
/// refresh into rotating the single-use refresh token out from under it —
/// whichever of them gets there first, the other sees the result, not a
/// half-applied one.
pub struct AuthState {
    pub store: Arc<dyn SessionStore>,
    pub tokens: Arc<LogtoTokens>,
}

impl Default for AuthState {
    fn default() -> Self {
        let store: Arc<dyn SessionStore> = Arc::new(KeyringStore);
        let tokens = Arc::new(LogtoTokens::new(store.clone()));
        Self { store, tokens }
    }
}

/// What the frontend sends. Mirrors [`Config`] but is the wire shape, so the
/// two can diverge without breaking either.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInput {
    pub endpoint: String,
    pub client_id: String,
    pub resource: String,
    /// Where the data server lives. The frontend sends `effective.apiUrl`.
    /// Stored on the session at sign-in so the sync connector knows
    /// where to upload without asking the frontend — it runs in the
    /// background and cannot.
    pub api_url: String,
}

impl ConfigInput {
    fn validated(self) -> Result<Config, AuthError> {
        let endpoint = self.endpoint.trim().trim_end_matches('/').to_string();
        if endpoint.is_empty() {
            return Err(AuthError::NotConfigured("no server address".into()));
        }
        if !endpoint.starts_with("http://") && !endpoint.starts_with("https://") {
            return Err(AuthError::NotConfigured(format!(
                "the server address must start with http:// or https://, got {endpoint:?}"
            )));
        }
        if self.client_id.trim().is_empty() {
            return Err(AuthError::NotConfigured("no application id".into()));
        }
        if self.resource.trim().is_empty() {
            // Without a requested resource Logto issues an opaque token the
            // Rust service cannot verify on its own.
            return Err(AuthError::NotConfigured("no API resource".into()));
        }
        if self.api_url.trim().is_empty() {
            return Err(AuthError::NotConfigured("no API address".into()));
        }
        Ok(Config {
            endpoint,
            client_id: self.client_id.trim().to_string(),
            resource: self.resource.trim().to_string(),
            api_url: self.api_url.trim().trim_end_matches('/').to_string(),
        })
    }
}

type R<T> = Result<T, String>;

/// Who is signed in, if anyone. Never returns the refresh token.
#[tauri::command]
pub async fn auth_status(state: State<'_, AuthState>) -> R<Option<SessionView>> {
    let store = state.store.clone();
    let session = blocking(move || store.load()).await.map_err(render)?;
    Ok(session.map(|s| s.view()))
}

/// Runs the whole Authorization Code + PKCE flow and stores the result.
#[tauri::command]
pub async fn auth_sign_in(
    app: AppHandle,
    state: State<'_, AuthState>,
    config: ConfigInput,
    screen: Option<FirstScreen>,
) -> R<SessionView> {
    let config = config.validated().map_err(render)?;
    let store = state.store.clone();
    let token_source = state.tokens.clone();
    sign_in(app, store, token_source, config, screen.unwrap_or_default())
        .await
        .map_err(render)
}

/// Proves the session is still good, and rotates the refresh token.
///
/// Without this, `auth_status` only reports what is in the credential store,
/// which stays "signed in" forever — after the refresh token expires, after it
/// is revoked from another device, after the server is rebuilt. This is what
/// makes the answer true rather than remembered.
///
/// A session the server has forgotten is cleared locally, so the user is told
/// once and can sign in again, rather than seeing a stale name and wondering
/// why nothing syncs.
#[tauri::command]
pub async fn auth_refresh(
    state: State<'_, AuthState>,
    config: ConfigInput,
) -> R<Option<SessionView>> {
    let config = config.validated().map_err(render)?;
    let store = state.store.clone();
    let token_source = state.tokens.clone();
    refresh(store, token_source, config).await.map_err(render)
}

/// Revokes the refresh token and forgets it. Keeps the local data.
///
/// Deliberately does not open a browser: Logto matches the post-logout
/// redirect exactly and our loopback port floats, so the round-trip cannot
/// work. The browser's own Logto session is not this app's session.
#[tauri::command]
pub async fn auth_sign_out(state: State<'_, AuthState>, config: ConfigInput) -> R<()> {
    let config = config.validated().map_err(render)?;
    let store = state.store.clone();
    let token_source = state.tokens.clone();
    sign_out(store, token_source, config).await.map_err(render)
}

fn render(e: AuthError) -> String {
    e.to_string()
}

/// Adds the resource we actually sent to `invalid_target`.
///
/// The provider's own wording is "resource indicator is missing, or unknown",
/// which names neither the value nor where it came from. The cause is almost
/// always that the identifier registered with the provider differs from this
/// string by something invisible — a pasted leading space, a trailing slash,
/// `http` against `https`. Quoting it makes a stray space visible instead of
/// something to go digging in a database for.
fn annotate_target_error(error: AuthError, config: &Config) -> AuthError {
    match error {
        AuthError::Provider(message) if message.contains("invalid_target") => {
            AuthError::Provider(format!(
                "{message} — {app} asked for \"{}\". Register exactly that as the \
                 API resource identifier, with no extra spaces.",
                config.resource,
                app = crate::identity::APP_NAME,
            ))
        }
        other => other,
    }
}

/// Runs a blocking closure off the main thread.
///
/// `pub(crate)` so [`super::access::LogtoTokens`] can reuse it: a credential
/// store read can block on a keychain prompt there too, off the main thread
/// for the same reason.
pub(crate) async fn blocking<T, F>(f: F) -> Result<T, AuthError>
where
    F: FnOnce() -> Result<T, AuthError> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AuthError::Storage(format!("background task failed: {e}")))?
}

async fn sign_in(
    app: AppHandle,
    store: Arc<dyn SessionStore>,
    token_source: Arc<LogtoTokens>,
    config: Config,
    screen: FirstScreen,
) -> Result<SessionView, AuthError> {
    let client = http_client()?;
    let discovery = fetch_discovery(&client, &config.endpoint).await?;

    if !discovery.supports_pkce_s256() {
        // Refuse rather than fall back to `plain`, which offers no protection.
        return Err(AuthError::Provider(
            "the server does not support PKCE with S256".into(),
        ));
    }

    let pkce = Pkce::generate();
    let state = pkce::random_urlsafe(32);
    let listener = Listener::bind()?;
    let redirect_uri = listener.redirect_uri().to_string();

    let url = flow::authorize_url(&discovery, &config, &pkce, &state, &redirect_uri, screen);
    open_in_system_browser(&app, &url)?;

    // The listener is blocking I/O, so it must not run on the async runtime's
    // main thread. Deliberately outside the lock below: waiting for the
    // browser can take up to five minutes, and must not block a concurrent
    // refresh or sign-out for someone else's session for that long.
    let expected = state.clone();
    let callback = blocking(move || listener.wait_for_callback(&expected, SIGN_IN_TIMEOUT))
        .await
        .map_err(|e| annotate_target_error(e, &config))?;

    // From here on it is token-endpoint and credential-store work, so it
    // shares the lock a background refresh and a sign-out also take — see
    // `AuthState`.
    let lock = token_source.refresh_lock();
    let _guard = lock.lock().await;

    // `GrantKind::SignIn`: there is no session yet to protect from being
    // wrongly cleared, so any OAuth-shaped 4xx here is reported as a genuine
    // refusal — and annotated the same way a refusal on the authorization
    // redirect already is, so an `invalid_target` returned by the token
    // endpoint instead of the redirect is just as diagnosable.
    let tokens = post_form(
        &client,
        &discovery.token_endpoint,
        flow::code_exchange_form(&config, &callback.code, &redirect_uri, &pkce.verifier),
        GrantKind::SignIn,
    )
    .await
    .map_err(|e| annotate_target_error(e, &config))?;

    let claims = verify_id_token(&client, &discovery, &config, &tokens).await?;
    let refresh_token = tokens.refresh_token.clone().ok_or_else(|| {
        // Without one the user is signed out at the next access-token expiry,
        // which almost always means `offline_access` was not granted.
        AuthError::Provider(
            "the server issued no refresh token — check that the application requests offline_access"
                .into(),
        )
    })?;

    let session = Session {
        endpoint: config.endpoint.clone(),
        client_id: config.client_id.clone(),
        subject: claims.sub,
        email: claims.email,
        name: claims.name,
        refresh_token,
        resource: Some(config.resource.clone()),
        api_url: Some(config.api_url.clone()),
    };

    let to_save = session.clone();
    let saving = store.clone();
    blocking(move || saving.save(&to_save)).await?;
    // A token cached for whoever was signed in before (or nobody) must never
    // be handed out for this session.
    token_source.invalidate();
    Ok(session.view())
}

async fn refresh(
    store: Arc<dyn SessionStore>,
    token_source: Arc<LogtoTokens>,
    config: Config,
) -> Result<Option<SessionView>, AuthError> {
    // Shared with `LogtoTokens`'s own background refresh and with sign-out —
    // see `AuthState` — so this explicit, frontend-driven refresh cannot race
    // either of them into posting the same single-use refresh token twice.
    let lock = token_source.refresh_lock();
    let _guard = lock.lock().await;
    let loading = store.clone();
    let Some(session) = blocking(move || loading.load()).await? else {
        return Ok(None);
    };

    // A session stored against a different server is not this server's
    // session. Refreshing it would send one server's token to another.
    if session.endpoint != config.endpoint {
        blocking(move || store.clear()).await?;
        token_source.invalidate();
        return Ok(None);
    }

    let client = http_client()?;
    let discovery = fetch_discovery(&client, &config.endpoint).await?;
    let tokens = match post_form(
        &client,
        &discovery.token_endpoint,
        flow::refresh_form(&config, &session.refresh_token),
        GrantKind::Refresh,
    )
    .await
    {
        Ok(tokens) => tokens,
        // The server no longer knows this token: revoked elsewhere, expired,
        // or the instance was rebuilt. Being offline is a network error and
        // must NOT sign the user out — only a refusal does.
        Err(AuthError::Provider(reason)) => {
            blocking(move || store.clear()).await?;
            token_source.invalidate();
            return Err(AuthError::Provider(reason));
        }
        Err(other) => return Err(other),
    };

    // Persisted before it is returned, let alone used. See `persist_rotation`.
    let updated = {
        let store = store.clone();
        let session = session.clone();
        let tokens = tokens.clone();
        blocking(move || flow::persist_rotation(store.as_ref(), &session, &tokens)).await?
    };
    let current = refreshed_identity(&client, &discovery, &config, &updated, &tokens).await;
    if current != updated {
        let saving = current.clone();
        blocking(move || store.save(&saving)).await?;
    }
    Ok(Some(current.view()))
}

/// The session with the name and email from the id token a refresh brought,
/// so a change made on the profile page shows without signing in again.
/// Unchanged when there is no id token, when it does not verify, or when it
/// names someone else — never a reason to fail a refresh that already
/// rotated.
///
/// `pub(crate)` so [`super::access::LogtoTokens`]'s background refresh keeps
/// the name current too.
pub(crate) async fn refreshed_identity(
    client: &reqwest::Client,
    discovery: &Discovery,
    config: &Config,
    session: &Session,
    tokens: &TokenResponse,
) -> Session {
    if tokens.id_token.is_none() {
        return session.clone();
    }
    match verify_id_token(client, discovery, config, tokens).await {
        Ok(claims) => session.with_identity(&claims).unwrap_or_else(|| {
            log::warn!("auth: a refreshed id token names another subject; keeping the stored name");
            session.clone()
        }),
        Err(e) => {
            log::warn!("auth: could not read the name from a refreshed id token: {e}");
            session.clone()
        }
    }
}

async fn sign_out(
    store: Arc<dyn SessionStore>,
    token_source: Arc<LogtoTokens>,
    config: Config,
) -> Result<(), AuthError> {
    // Shared with `LogtoTokens`'s own background refresh and with the
    // frontend-driven refresh — see `AuthState` — so this cannot clear the
    // session out from under a persist_rotation that is already in flight.
    let lock = token_source.refresh_lock();
    let _guard = lock.lock().await;

    let loading = store.clone();
    let Some(session) = blocking(move || loading.load()).await? else {
        return Ok(()); // Already signed out. Not an error.
    };

    // Best effort. A revocation that fails must not strand the user signed in
    // on this machine — the local tokens go either way.
    if let Ok(client) = http_client() {
        if let Ok(discovery) = fetch_discovery(&client, &config.endpoint).await {
            if let Some(revocation) = discovery.revocation_endpoint.as_deref() {
                let form = vec![
                    ("token", session.refresh_token.clone()),
                    ("token_type_hint", "refresh_token".to_string()),
                    ("client_id", config.client_id.clone()),
                ];
                let _ = client.post(revocation).form(&form).send().await;
            }
        }
    }

    blocking(move || store.clear()).await?;
    token_source.invalidate();
    Ok(())
}

pub(crate) fn http_client() -> Result<reqwest::Client, AuthError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| AuthError::Network(e.to_string()))
}

pub(crate) async fn fetch_discovery(
    client: &reqwest::Client,
    endpoint: &str,
) -> Result<Discovery, AuthError> {
    let url = Discovery::url_for(endpoint);
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| AuthError::Network(e.to_string()))?;
    if !response.status().is_success() {
        return Err(AuthError::Provider(format!(
            "{url} returned {}",
            response.status()
        )));
    }
    // `tauri-plugin-http`'s reqwest is built without the `json` feature, so
    // every response is decoded through serde_json explicitly.
    let body = response
        .text()
        .await
        .map_err(|e| AuthError::Network(e.to_string()))?;
    serde_json::from_str(&body)
        .map_err(|e| AuthError::Provider(format!("the discovery document could not be read: {e}")))
}

/// Which grant a token-endpoint call is for — the two read the same kind of
/// response very differently.
///
/// Sign-in's code exchange has no existing session to protect: whatever the
/// provider says no to is worth surfacing plainly, annotated the same way a
/// refusal on the authorization redirect already is (see
/// `annotate_target_error`). A refresh, by contrast, *is* protecting an
/// existing session — clearing it is a real, visible, disruptive action, so
/// only the two OAuth errors that specifically mean "this exact grant is
/// dead" earn that.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum GrantKind {
    /// The authorization code exchange, during sign-in.
    SignIn,
    /// A `refresh_token` grant, renewing an existing session.
    Refresh,
}

pub(crate) async fn post_form(
    client: &reqwest::Client,
    url: &str,
    form: Vec<(&'static str, String)>,
    grant: GrantKind,
) -> Result<TokenResponse, AuthError> {
    let response = client
        .post(url)
        .form(&form)
        .send()
        .await
        .map_err(|e| AuthError::Network(e.to_string()))?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|e| AuthError::Network(e.to_string()))?;
    classify_token_response(status, &body, grant)
}

/// Turns a raw token-endpoint response into either a token, or an error
/// classified for the caller's purpose — shared by `commands::sign_in`,
/// `commands::refresh` and `access::LogtoTokens`'s own refresh, all of which
/// call `post_form`, so the network-vs-provider judgement (5xx, 429, an
/// unreadable body — a captive portal's HTML login page, a proxy's error
/// page — are always `Network`, whichever grant this is) only has to be
/// right once.
///
/// What counts as a `Provider` refusal on a 4xx OAuth-shaped body is *not*
/// one global rule, though — it depends on what the caller would do with a
/// `Provider` error, per `grant`:
/// - [`GrantKind::SignIn`]: there is no session yet to wrongly clear, so any
///   OAuth error at all is reported as a refusal, with its own text. This is
///   what lets `annotate_target_error` recognise and enrich `invalid_target`
///   when a provider returns it from the code exchange rather than (or as
///   well as) the authorization redirect.
/// - [`GrantKind::Refresh`]: refusal is narrow on purpose, because a
///   `Provider` here clears an existing session. Only the provider
///   explicitly saying the grant or the client is no longer good
///   (`invalid_grant` — the refresh token was revoked, expired, or already
///   used; `invalid_client` — the client registration itself is gone) is a
///   refusal. Any other OAuth error (`access_denied`, `invalid_scope`,
///   `server_error`...) says nothing definite about whether the session is
///   still good, so it is `Network` and the session is kept.
pub(crate) fn classify_token_response(
    status: reqwest::StatusCode,
    body: &str,
    grant: GrantKind,
) -> Result<TokenResponse, AuthError> {
    if status.is_success() {
        return serde_json::from_str(body).map_err(|e| {
            // A 2xx is not proof the body is the provider's answer — a
            // captive portal answers every request with 200 and an HTML
            // login page. That is not a refusal either.
            AuthError::Network(format!("the token response could not be read: {e}"))
        });
    }

    let message = describe_token_error(status, body);
    let is_refusal = status.as_u16() < 500
        && match (oauth_error_code(body), grant) {
            (Some(_), GrantKind::SignIn) => true,
            (Some(code), GrantKind::Refresh) => is_grant_refusal(&code),
            (None, _) => false,
        };

    if is_refusal {
        Err(AuthError::Provider(message))
    } else {
        Err(AuthError::Network(message))
    }
}

/// Whether an OAuth `error` value means the provider is refusing this
/// specific grant or client outright, as opposed to a transient problem or an
/// error unrelated to whether the session is still good. Only meaningful for
/// [`GrantKind::Refresh`] — see [`classify_token_response`].
fn is_grant_refusal(error: &str) -> bool {
    matches!(error, "invalid_grant" | "invalid_client")
}

/// The parsed `error` field of an OAuth error body, if the body is shaped
/// like one at all. `None` for anything else — an HTML page, plain text, an
/// empty body — rather than guessing what a non-OAuth body means.
fn oauth_error_code(body: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct OAuthError {
        error: String,
    }
    serde_json::from_str::<OAuthError>(body)
        .ok()
        .map(|e| e.error)
}

/// Pulls `error` / `error_description` out of an OAuth error body when they
/// are there, and falls back to the raw body when they are not.
fn describe_token_error(status: reqwest::StatusCode, body: &str) -> String {
    #[derive(Deserialize)]
    struct OAuthError {
        error: String,
        error_description: Option<String>,
    }
    match serde_json::from_str::<OAuthError>(body) {
        Ok(e) => match e.error_description {
            Some(d) => format!("{} ({d})", e.error),
            None => e.error,
        },
        Err(_) => format!("{status}: {}", body.chars().take(200).collect::<String>()),
    }
}

/// Verifies the id token against the provider's key set, using the algorithm
/// the discovery document advertises.
async fn verify_id_token(
    client: &reqwest::Client,
    discovery: &Discovery,
    config: &Config,
    tokens: &TokenResponse,
) -> Result<IdClaims, AuthError> {
    let id_token = tokens
        .id_token
        .as_deref()
        .ok_or_else(|| AuthError::Provider("the server issued no id token".into()))?;

    let algorithm = discovery.id_token_algorithm()?;
    let header = jsonwebtoken::decode_header(id_token)
        .map_err(|e| AuthError::Provider(format!("the id token header is unreadable: {e}")))?;

    let jwks_body = client
        .get(&discovery.jwks_uri)
        .send()
        .await
        .map_err(|e| AuthError::Network(e.to_string()))?
        .text()
        .await
        .map_err(|e| AuthError::Network(e.to_string()))?;
    let jwks: jsonwebtoken::jwk::JwkSet = serde_json::from_str(&jwks_body)
        .map_err(|e| AuthError::Provider(format!("the key set could not be read: {e}")))?;

    // Matched by key id when the token names one, so a provider that publishes
    // several keys still works, and a rotated key is a clean failure rather
    // than a wrong-key verification error.
    let jwk = match header.kid.as_deref() {
        Some(kid) => jwks.find(kid),
        None => jwks.keys.first(),
    }
    .ok_or_else(|| {
        AuthError::Provider("the id token was signed with a key the server does not publish".into())
    })?;

    let key = jsonwebtoken::DecodingKey::from_jwk(jwk)
        .map_err(|e| AuthError::Provider(format!("the signing key is unusable: {e}")))?;

    let mut validation = jsonwebtoken::Validation::new(algorithm);
    validation.set_issuer(&[discovery.issuer.as_str()]);
    validation.set_audience(&[config.client_id.as_str()]);

    jsonwebtoken::decode::<IdClaims>(id_token, &key, &validation)
        .map(|data| data.claims)
        .map_err(|e| AuthError::Provider(format!("the id token did not verify: {e}")))
}

/// The **system browser**, never an embedded webview: in a webview the user
/// cannot check the address bar, and it shares no session with the browser
/// they already trust.
///
/// A debug build with `<SLUG>_AUTH_URL_FILE` set writes the address to that
/// file instead, for a test harness to open in a browser it drives.
fn open_in_system_browser(app: &AppHandle, url: &str) -> Result<(), AuthError> {
    use tauri_plugin_opener::OpenerExt as _;
    if let Some(path) = crate::identity::debug_env(crate::identity::AUTH_URL_FILE_ENV) {
        return std::fs::write(&path, url)
            .map_err(|e| AuthError::Loopback(format!("could not write the sign-in address: {e}")));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| AuthError::Loopback(format!("could not open the browser: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(endpoint: &str, client_id: &str, resource: &str) -> ConfigInput {
        input_with_api_url(endpoint, client_id, resource, "https://api.example.com")
    }

    fn input_with_api_url(
        endpoint: &str,
        client_id: &str,
        resource: &str,
        api_url: &str,
    ) -> ConfigInput {
        ConfigInput {
            endpoint: endpoint.into(),
            client_id: client_id.into(),
            resource: resource.into(),
            api_url: api_url.into(),
        }
    }

    #[test]
    fn a_valid_config_is_accepted_and_trimmed() {
        let config = input_with_api_url(
            "  http://localhost:3001/ ",
            " app ",
            " https://api.example.com ",
            " https://api.example.com/ ",
        )
        .validated()
        .unwrap();
        assert_eq!(config.endpoint, "http://localhost:3001");
        assert_eq!(config.client_id, "app");
        assert_eq!(config.resource, "https://api.example.com");
        assert_eq!(config.api_url, "https://api.example.com");
    }

    #[test]
    fn an_endpoint_without_a_scheme_is_refused_with_a_reason() {
        let err = input("localhost:3001", "app", "r").validated().unwrap_err();
        match err {
            AuthError::NotConfigured(m) => assert!(m.contains("http://"), "{m}"),
            other => panic!("expected NotConfigured, got {other:?}"),
        }
    }

    #[test]
    fn an_empty_endpoint_or_client_id_is_refused() {
        assert!(input("   ", "app", "r").validated().is_err());
        assert!(input("http://x", "  ", "r").validated().is_err());
    }

    /// Without a requested resource Logto issues an opaque token, which fails
    /// much later and much less clearly.
    #[test]
    fn a_missing_api_resource_is_refused_up_front() {
        let err = input("http://x", "app", "  ").validated().unwrap_err();
        match err {
            AuthError::NotConfigured(m) => assert!(m.contains("resource"), "{m}"),
            other => panic!("expected NotConfigured, got {other:?}"),
        }
    }

    /// The sync connector runs in the background and cannot ask the
    /// frontend for an address, so a missing one is refused here rather than
    /// discovered much later, mid-sync.
    #[test]
    fn a_missing_api_url_is_refused_up_front() {
        let err = input_with_api_url("http://x", "app", "r", "  ")
            .validated()
            .unwrap_err();
        match err {
            AuthError::NotConfigured(m) => assert!(m.contains("API address"), "{m}"),
            other => panic!("expected NotConfigured, got {other:?}"),
        }
    }

    #[test]
    fn an_oauth_error_body_is_reported_with_its_description() {
        let described = describe_token_error(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error":"invalid_grant","error_description":"code expired"}"#,
        );
        assert!(described.contains("invalid_grant"), "{described}");
        assert!(described.contains("code expired"), "{described}");
    }

    #[test]
    fn a_non_json_error_body_still_says_something_useful() {
        let described =
            describe_token_error(reqwest::StatusCode::INTERNAL_SERVER_ERROR, "<html>oops");
        assert!(described.contains("500"), "{described}");
        assert!(described.contains("oops"), "{described}");
    }

    /// A validated config, as `sign_in` would be holding by the time a
    /// provider error comes back.
    fn validated_config() -> Config {
        input(
            "http://localhost:3001/oidc",
            "app",
            "https://api.example.com",
        )
        .validated()
        .unwrap()
    }

    /// The provider says "resource indicator is missing, or unknown" and names
    /// neither the value nor where it came from. Quoting what we sent is what
    /// turns a pasted leading space from a database dig into something you can
    /// see on screen.
    #[test]
    fn an_invalid_target_error_quotes_the_resource_that_was_sent() {
        let config = validated_config();
        let annotated = annotate_target_error(
            AuthError::Provider("invalid_target: resource indicator is missing, or unknown".into()),
            &config,
        );
        match annotated {
            AuthError::Provider(m) => {
                assert!(m.contains("invalid_target"), "keeps the original: {m}");
                assert!(
                    m.contains("\"https://api.example.com\""),
                    "quotes what was sent, so whitespace shows: {m}"
                );
            }
            other => panic!("expected a provider error, got {other:?}"),
        }
    }

    /// Every other failure is left exactly as it was.
    #[test]
    fn other_errors_are_not_annotated() {
        let config = validated_config();
        for error in [
            AuthError::Provider("invalid_redirect_uri".into()),
            AuthError::TimedOut,
            AuthError::Network("refused".into()),
        ] {
            assert_eq!(annotate_target_error(error.clone(), &config), error);
        }
    }

    /// A huge HTML error page must not become the error message.
    #[test]
    fn a_long_error_body_is_truncated() {
        let described = describe_token_error(reqwest::StatusCode::BAD_GATEWAY, &"x".repeat(5000));
        assert!(described.len() < 300, "was {} characters", described.len());
    }

    #[test]
    fn a_valid_2xx_body_parses_as_a_token_response() {
        let tokens = classify_token_response(
            reqwest::StatusCode::OK,
            r#"{"access_token":"a"}"#,
            GrantKind::Refresh,
        )
        .unwrap();
        assert_eq!(tokens.access_token, "a");
    }

    /// The one case that actually means the session is dead: the provider is
    /// refusing this exact refresh token or client registration.
    #[test]
    fn invalid_grant_is_a_provider_refusal_on_a_refresh() {
        let result = classify_token_response(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error":"invalid_grant","error_description":"the refresh token is no longer valid"}"#,
            GrantKind::Refresh,
        );
        assert!(matches!(result, Err(AuthError::Provider(_))), "{result:?}");
    }

    #[test]
    fn invalid_client_is_also_a_provider_refusal_on_a_refresh() {
        let result = classify_token_response(
            reqwest::StatusCode::UNAUTHORIZED,
            r#"{"error":"invalid_client"}"#,
            GrantKind::Refresh,
        );
        assert!(matches!(result, Err(AuthError::Provider(_))), "{result:?}");
    }

    /// A `5xx` must never clear the session, even if — implausibly — it
    /// carries a body that would otherwise read as a refusal. A proxy or load
    /// balancer's own error page, not the provider's answer, is what usually
    /// produces this. True for either grant.
    #[test]
    fn a_5xx_is_network_class_even_with_a_refusal_shaped_body() {
        for grant in [GrantKind::Refresh, GrantKind::SignIn] {
            let result = classify_token_response(
                reqwest::StatusCode::SERVICE_UNAVAILABLE,
                r#"{"error":"invalid_grant"}"#,
                grant,
            );
            assert!(matches!(result, Err(AuthError::Network(_))), "{result:?}");
        }
    }

    #[test]
    fn a_429_is_network_class() {
        for grant in [GrantKind::Refresh, GrantKind::SignIn] {
            let result =
                classify_token_response(reqwest::StatusCode::TOO_MANY_REQUESTS, "slow down", grant);
            assert!(matches!(result, Err(AuthError::Network(_))), "{result:?}");
        }
    }

    /// A captive portal, or any proxy that answers every request with 200 and
    /// an HTML page: not JSON, not a refusal, must not be read as one. True
    /// for either grant.
    #[test]
    fn an_unreadable_2xx_body_is_network_class_not_a_refusal() {
        for grant in [GrantKind::Refresh, GrantKind::SignIn] {
            let result = classify_token_response(
                reqwest::StatusCode::OK,
                "<html><body>Please log in to the WiFi</body></html>",
                grant,
            );
            assert!(matches!(result, Err(AuthError::Network(_))), "{result:?}");
        }
    }

    /// An OAuth error that is not about the grant itself — access was denied,
    /// the scope was wrong, the provider had an internal error — is not proof
    /// the *refresh token* is dead, so a refresh must not clear the session
    /// over it.
    #[test]
    fn an_unrelated_oauth_error_on_a_refresh_is_network_class_not_a_refusal() {
        let result = classify_token_response(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error":"access_denied"}"#,
            GrantKind::Refresh,
        );
        assert!(matches!(result, Err(AuthError::Network(_))), "{result:?}");
    }

    /// The opposite rule for sign-in: there is no session yet to protect, so
    /// any OAuth-shaped 4xx from the code exchange is a genuine, reportable
    /// refusal — not narrowed to `invalid_grant`/`invalid_client` the way a
    /// refresh is. Without this, a misconfigured resource, a wrong scope, a
    /// denied consent — anything but those two exact codes — would surface as
    /// "could not reach the sign-in server", which is simply false: the
    /// server was reached, and it said no.
    #[test]
    fn any_oauth_error_on_sign_in_is_a_provider_refusal() {
        for body in [
            r#"{"error":"access_denied"}"#,
            r#"{"error":"invalid_target","error_description":"resource indicator is missing, or unknown"}"#,
            r#"{"error":"invalid_request"}"#,
        ] {
            let result =
                classify_token_response(reqwest::StatusCode::BAD_REQUEST, body, GrantKind::SignIn);
            assert!(
                matches!(result, Err(AuthError::Provider(_))),
                "{body}: {result:?}"
            );
        }
    }

    /// A code-exchange refusal must reach `annotate_target_error` as a
    /// `Provider` error carrying `invalid_target`, so the resource that was
    /// actually sent gets quoted in what the user sees — the same enrichment
    /// the authorization-redirect path gets. Driven through
    /// `classify_token_response` itself (the function sign-in's real code
    /// path calls), not a hand-built `AuthError::Provider`.
    #[test]
    fn a_code_exchange_refusal_during_sign_in_is_annotated_with_the_resource() {
        let config = validated_config();
        let raw = classify_token_response(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error":"invalid_target","error_description":"resource indicator is missing, or unknown"}"#,
            GrantKind::SignIn,
        )
        .unwrap_err();

        let rendered = annotate_target_error(raw, &config).to_string();

        assert!(
            rendered.contains("the sign-in server refused"),
            "{rendered}"
        );
        assert!(
            rendered.contains("\"https://api.example.com\""),
            "quotes what was sent: {rendered}"
        );
    }
}
