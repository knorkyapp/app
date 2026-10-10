//! Turning a stored session into a bearer token the sync connector can send.
//!
//! Nothing here runs unless sync is enabled. [`LogtoTokens`] holds the one
//! access token in memory that every upload and download reuses, refreshing
//! it only when it is about to expire or when the caller insists — a `401`
//! from the API is exactly "insist".
//!
//! The refresh token itself never lives here. It stays in [`SessionStore`],
//! read only for the moment of a refresh, and the rotated one is persisted
//! before this returns anything — the same ordering `commands::refresh`
//! follows, for the same reason: Logto invalidates the old refresh token the
//! instant it issues a new one.
//!
//! Two things make that safe under the concurrency a background sync
//! connector brings:
//!
//! - **One refresh at a time, for this session.** [`LogtoTokens::refresh_lock`]
//!   is held for the whole of [`AccessTokenSource::access_token`] — check the
//!   cache, refresh, persist, cache the result — and the very same lock is
//!   shared with `commands::sign_in`/`refresh`/`sign_out` via `AuthState`.
//!   Without it, two concurrent callers with a cold cache would both post the
//!   same (single-use, rotating) refresh token; the loser gets `invalid_grant`
//!   and, worse, could clear a session the winner just legitimately renewed.
//!   A foreground sign-out taking the same lock means it cannot race a
//!   background `persist_rotation` either.
//! - **The cache belongs to a session, not just to this process.** A
//!   different account signing in on this device — or signing out, or the
//!   session being refused — must never hand out a token for the session
//!   that is no longer current, so every change to the stored session
//!   (`sign_in`, `sign_out`, `refresh` and the refusal below) calls
//!   [`LogtoTokens::invalidate`]. That is what lets an unexpired entry be
//!   handed out without reading the credential store on every request. When
//!   the store is read (to refresh), the entry is also keyed on the session's
//!   identity (endpoint, client id, subject, resource, api url) and compared
//!   against what was loaded.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use tauri_plugin_http::reqwest;

use super::commands::{
    blocking, fetch_discovery, http_client, post_form, refreshed_identity, GrantKind,
};
use super::flow::{self, Config};
use super::session::{sync_target, Session, SessionStore};
use super::AuthError;

/// An async trait method's return type, spelled out by hand.
///
/// `async_trait` is in the dependency tree, but only as `powersync`'s own
/// transitive dependency — not this crate's, so it cannot be named here
/// without adding a new direct dependency for the sake of one trait.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Where the sync connector gets a bearer token. A trait so the connector
/// can be tested against a fake that never touches the network.
pub trait AccessTokenSource: Send + Sync {
    /// A cached token, or a freshly refreshed one.
    ///
    /// `force_refresh` is what a `401` from the API means: the cached token
    /// still looks unexpired here while the server has already stopped
    /// honouring it, so the cache cannot be trusted this once.
    ///
    /// `rejected` is the token that earned the `401`, when the caller has
    /// one. Two callers can hit `401` on the same stale token at once; without
    /// naming which token was rejected, both would force a real refresh, and
    /// the loser would post an already-superseded refresh token right after
    /// the winner rotated it. Naming it lets the loser notice the cache has
    /// already moved past its rejection and reuse that result instead of
    /// hitting the network again. Pass `None` to always force a real refresh
    /// regardless of what is cached (used when there is no specific rejected
    /// token to compare against).
    fn access_token<'a>(
        &'a self,
        force_refresh: bool,
        rejected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<String, AuthError>>;
}

/// How long a token response's `expires_in` is trusted for: minus a safety
/// margin, so a refresh happens comfortably before the provider would reject
/// the old token, never after. Absent `expires_in`, Logto's usual access
/// token lifetime is assumed rather than treating the token as expired
/// already.
fn cache_duration(expires_in: Option<i64>) -> Duration {
    const DEFAULT_SECS: i64 = 3600;
    const MARGIN_SECS: i64 = 60;
    let secs = expires_in.unwrap_or(DEFAULT_SECS).max(0);
    Duration::from_secs((secs - MARGIN_SECS).max(0) as u64)
}

/// What a cached access token was issued for. Compared against the session
/// loaded fresh from the store on every call, so a cache entry from a
/// different account (or a different server) is never handed out.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SessionKey {
    endpoint: String,
    client_id: String,
    subject: String,
    resource: String,
    api_url: String,
}

impl SessionKey {
    fn for_session(session: &Session, api_url: &str, resource: &str) -> Self {
        Self {
            endpoint: session.endpoint.clone(),
            client_id: session.client_id.clone(),
            subject: session.subject.clone(),
            resource: resource.to_string(),
            api_url: api_url.to_string(),
        }
    }
}

#[derive(Debug, Clone)]
struct CacheEntry {
    key: SessionKey,
    token: String,
    expires_at: tokio::time::Instant,
}

/// Caches a Logto access token in memory and refreshes it on demand.
pub struct LogtoTokens {
    store: Arc<dyn SessionStore>,
    /// A plain, blocking mutex: never held across an `.await`, only for the
    /// quick read/write of a cache entry. The cross-await serialization that
    /// actually matters is `refresh_lock`, below.
    cache: StdMutex<Option<CacheEntry>>,
    http: reqwest::Client,
    /// Held for the whole of a refresh — see the module doc comment. Shared
    /// (the same `Arc`) with `AuthState` so `commands::sign_in`/`refresh`/
    /// `sign_out` serialize against this instance's own refreshes too.
    refresh_lock: Arc<tokio::sync::Mutex<()>>,
}

impl LogtoTokens {
    /// Infallible on purpose: this is built once, by `AuthState::default`,
    /// long before anyone is signed in, and must never panic the app at
    /// startup over something as recoverable as a client with no explicit
    /// timeout. `http_client()` failing at all takes a broken TLS backend.
    pub fn new(store: Arc<dyn SessionStore>) -> Self {
        Self {
            store,
            cache: StdMutex::new(None),
            http: http_client().unwrap_or_else(|_| reqwest::Client::new()),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
        }
    }

    /// The lock every token-endpoint/credential-store operation for this
    /// session takes. Cloning the `Arc` — not creating a new lock — is the
    /// whole point: `AuthState` hands this exact clone to
    /// `commands::sign_in`/`refresh`/`sign_out`.
    pub(crate) fn refresh_lock(&self) -> Arc<tokio::sync::Mutex<()>> {
        self.refresh_lock.clone()
    }

    /// Forgets the cached access token. Called whenever the stored session
    /// changes — sign-in, sign-out, and every refusal that clears it: a token
    /// cached for the previous session, or for nobody, must never be handed
    /// out for the new one. That is also what lets [`Self::access_token`]
    /// trust an entry without reading the credential store again.
    pub fn invalidate(&self) {
        *self.cache.lock().unwrap() = None;
    }

    fn cached_entry(&self) -> Option<CacheEntry> {
        self.cache.lock().unwrap().clone()
    }

    fn store_entry(&self, entry: CacheEntry) {
        *self.cache.lock().unwrap() = Some(entry);
    }

    /// Loads the session, refreshes against its own endpoint, and — the
    /// point of the whole function — persists the rotated refresh token
    /// before caching or returning the new access token.
    ///
    /// Assumes `refresh_lock` is already held by the caller.
    async fn refresh_and_cache(
        &self,
        session: &Session,
        key: SessionKey,
        api_url: String,
        resource: String,
    ) -> Result<String, AuthError> {
        let config = Config {
            endpoint: session.endpoint.clone(),
            client_id: session.client_id.clone(),
            resource,
            api_url,
        };

        let discovery = fetch_discovery(&self.http, &config.endpoint).await?;
        let form = flow::refresh_form(&config, &session.refresh_token);
        let tokens = match post_form(
            &self.http,
            &discovery.token_endpoint,
            form,
            GrantKind::Refresh,
        )
        .await
        {
            Ok(tokens) => tokens,
            // The provider explicitly refused this grant: revoked, expired,
            // already used. Cleared exactly as `commands::refresh` clears it.
            // Anything else — a 5xx, a captive portal, a timeout — is
            // `Network` and falls through untouched: being offline, or the
            // provider having a bad moment, must not sign anyone out.
            Err(AuthError::Provider(reason)) => {
                let store = self.store.clone();
                blocking(move || store.clear()).await?;
                self.invalidate();
                return Err(AuthError::Provider(reason));
            }
            Err(other) => return Err(other),
        };

        // Persisted before it is cached, let alone returned. See
        // `flow::persist_rotation`.
        let store = self.store.clone();
        let to_persist = session.clone();
        let response = tokens.clone();
        let rotated =
            blocking(move || flow::persist_rotation(store.as_ref(), &to_persist, &response))
                .await?;

        // A name changed on the profile page, shown at the next start.
        let current = refreshed_identity(&self.http, &discovery, &config, &rotated, &tokens).await;
        if current != rotated {
            let store = self.store.clone();
            blocking(move || store.save(&current)).await?;
        }

        let access_token = tokens.access_token.clone();
        let expires_at = tokio::time::Instant::now() + cache_duration(tokens.expires_in);
        self.store_entry(CacheEntry {
            key,
            token: access_token.clone(),
            expires_at,
        });
        Ok(access_token)
    }
}

impl AccessTokenSource for LogtoTokens {
    fn access_token<'a>(
        &'a self,
        force_refresh: bool,
        rejected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<String, AuthError>> {
        Box::pin(async move {
            // Held for the entire operation: see the module doc comment.
            // Nothing below this point can interleave with another call to
            // `access_token`, nor with a `sign_in`/`refresh`/`sign_out` that
            // took the same lock.
            let _guard = self.refresh_lock.lock().await;

            // Every upload and download asks for a token; the OS credential
            // store is not read for each of them. An entry in the cache
            // belongs to the session stored now — every change to that
            // session invalidates it (`invalidate`) — so an unexpired one
            // is the answer.
            if !force_refresh {
                if let Some(entry) = self.cached_entry() {
                    if tokio::time::Instant::now() < entry.expires_at {
                        return Ok(entry.token);
                    }
                }
            }

            let loading = self.store.clone();
            let Some(session) = blocking(move || loading.load()).await? else {
                return Err(AuthError::NotSignedIn);
            };

            // A session stored before sync existed, or one whose fields were
            // never filled in, cannot be refreshed against an API it does
            // not know the address of — and that check must happen before
            // any network call, not after a wasted round trip.
            let (api_url, resource) = sync_target(&session)?;
            let key = SessionKey::for_session(&session, &api_url, &resource);

            if let Some(entry) = self.cached_entry() {
                if entry.key == key {
                    if !force_refresh && tokio::time::Instant::now() < entry.expires_at {
                        return Ok(entry.token);
                    }
                    if force_refresh {
                        if let Some(rejected) = rejected {
                            if entry.token != rejected
                                && tokio::time::Instant::now() < entry.expires_at
                            {
                                // Someone else already refreshed past the
                                // token this caller was rejected for, while
                                // this caller was waiting for the lock — and
                                // what they got is not itself stale, or
                                // handing it back would just earn the next
                                // caller a second, pointless round trip.
                                return Ok(entry.token);
                            }
                        }
                    }
                }
                // A different session's cache entry is simply stale here —
                // fall through to a real refresh rather than trusting it.
            }

            self.refresh_and_cache(&session, key, api_url, resource)
                .await
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::session::test_support::FakeStore;
    use std::io::{BufRead as _, BufReader, Read as _, Write as _};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex as ScriptMutex;

    /// What the mock token endpoint answers with, one entry per request, in
    /// order.
    enum TokenReply {
        Ok {
            access_token: &'static str,
            refresh_token: &'static str,
            expires_in: Option<i64>,
        },
        InvalidGrant,
        /// `5xx`: transient, must never be read as a refusal.
        ServerError,
        /// `200` with an HTML body — a captive portal, a proxy's login page.
        /// Not JSON, not a refusal either.
        CaptivePortalHtml,
        /// The connection is closed without any response — what a dropped
        /// network connection looks like from the client's side, as opposed
        /// to a provider that answered "no".
        Drop,
    }

    impl TokenReply {
        fn ok(access_token: &'static str, refresh_token: &'static str, expires_in: i64) -> Self {
            Self::Ok {
                access_token,
                refresh_token,
                expires_in: Some(expires_in),
            }
        }
    }

    /// A Logto-shaped OIDC provider: a fixed discovery document and a
    /// scripted `/token` endpoint, over a real loopback socket.
    ///
    /// Hand-rolled rather than pulled from a crate, the same call `auth::
    /// loopback` already makes: nothing in this crate's dependency tree is an
    /// async HTTP server, and a handful of request/response pairs do not need
    /// one.
    struct MockLogto {
        endpoint: String,
        token_calls: Arc<AtomicUsize>,
        discovery_calls: Arc<AtomicUsize>,
    }

    impl MockLogto {
        fn start(replies: Vec<TokenReply>) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind a loopback port");
            let port = listener.local_addr().unwrap().port();
            let endpoint = format!("http://127.0.0.1:{port}");
            let discovery_body = format!(
                r#"{{"issuer":"{endpoint}","authorization_endpoint":"{endpoint}/auth","token_endpoint":"{endpoint}/token","jwks_uri":"{endpoint}/jwks"}}"#
            );
            let token_calls = Arc::new(AtomicUsize::new(0));
            let discovery_calls = Arc::new(AtomicUsize::new(0));
            let calls = token_calls.clone();
            let disco_calls = discovery_calls.clone();
            let replies = ScriptMutex::new(replies.into_iter());

            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { break };
                    let Some((_method, path)) = read_request(&stream) else {
                        continue;
                    };

                    if path.starts_with("/.well-known") {
                        disco_calls.fetch_add(1, Ordering::SeqCst);
                        write_response(&mut stream, 200, &discovery_body);
                        continue;
                    }
                    if path == "/token" {
                        calls.fetch_add(1, Ordering::SeqCst);
                        if let Some(reply) = replies.lock().unwrap().next() {
                            match reply {
                                TokenReply::Ok {
                                    access_token,
                                    refresh_token,
                                    expires_in,
                                } => {
                                    let expires_field = match expires_in {
                                        Some(v) => format!(r#","expires_in":{v}"#),
                                        None => String::new(),
                                    };
                                    let body = format!(
                                        r#"{{"access_token":"{access_token}","refresh_token":"{refresh_token}"{expires_field}}}"#
                                    );
                                    write_response(&mut stream, 200, &body);
                                }
                                TokenReply::InvalidGrant => write_response(
                                    &mut stream,
                                    400,
                                    r#"{"error":"invalid_grant","error_description":"the refresh token is no longer valid"}"#,
                                ),
                                TokenReply::ServerError => {
                                    write_response(&mut stream, 503, "service unavailable")
                                }
                                TokenReply::CaptivePortalHtml => write_response(
                                    &mut stream,
                                    200,
                                    "<html><body>Please log in to the WiFi</body></html>",
                                ),
                                // No response at all — `stream` closes when it
                                // drops at the end of this iteration.
                                TokenReply::Drop => {}
                            }
                        }
                        continue;
                    }
                    write_response(&mut stream, 404, r#"{"error":"not_found"}"#);
                }
            });

            Self {
                endpoint,
                token_calls,
                discovery_calls,
            }
        }

        fn token_call_count(&self) -> usize {
            self.token_calls.load(Ordering::SeqCst)
        }

        fn discovery_call_count(&self) -> usize {
            self.discovery_calls.load(Ordering::SeqCst)
        }

        /// A session pointed at this mock, with both sync fields filled in.
        fn session(&self) -> Session {
            Session {
                endpoint: self.endpoint.clone(),
                client_id: "native-app".into(),
                subject: "user-1".into(),
                email: None,
                name: None,
                refresh_token: "rt-0".into(),
                resource: Some("https://api.example.com".into()),
                api_url: Some("https://api.example.com".into()),
            }
        }
    }

    /// Reads the request line, the headers, and — from the very same buffered
    /// reader — the body.
    ///
    /// This has to be one reader, not a header-parsing one followed by a
    /// separately cloned one for the body: `BufReader` pulls a whole TCP
    /// segment into its own buffer on each fill, which for a small POST
    /// often means the body arrives bundled with the headers in the first
    /// read. A second clone of the socket never sees those bytes — they were
    /// already drained into the first reader's buffer — and then blocks
    /// forever waiting for bytes the client already sent. Reading the body
    /// off the same reader that read the headers is what avoids that.
    fn read_request(stream: &TcpStream) -> Option<(String, String)> {
        let mut reader = BufReader::new(stream.try_clone().ok()?);
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let mut parts = line.split_whitespace();
        let method = parts.next()?.to_string();
        let path = parts.next()?.to_string();

        let mut content_length = 0usize;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).ok()? == 0 {
                break;
            }
            if header.trim().is_empty() {
                break;
            }
            if let Some((key, value)) = header.split_once(':') {
                if key.trim().eq_ignore_ascii_case("content-length") {
                    content_length = value.trim().parse().unwrap_or(0);
                }
            }
        }
        if content_length > 0 {
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).ok()?;
        }
        Some((method, path))
    }

    fn write_response(stream: &mut TcpStream, status: u16, body: &str) {
        let reason = if status == 200 { "OK" } else { "Error" };
        let _ = write!(
            stream,
            "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = stream.flush();
    }

    fn tokens_for(store: Arc<dyn SessionStore>) -> LogtoTokens {
        LogtoTokens {
            store,
            cache: StdMutex::new(None),
            http: http_client().unwrap(),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
        }
    }

    #[test]
    fn cache_duration_leaves_a_60_second_margin_and_defaults_to_an_hour() {
        assert_eq!(cache_duration(Some(3600)), Duration::from_secs(3540));
        assert_eq!(cache_duration(None), Duration::from_secs(3540));
        assert_eq!(cache_duration(Some(30)), Duration::from_secs(0));
        assert_eq!(cache_duration(Some(-5)), Duration::from_secs(0));
    }

    #[tokio::test]
    async fn a_valid_cached_token_is_reused_without_a_second_request() {
        let mock = MockLogto::start(vec![TokenReply::ok("at-1", "rt-1", 3600)]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store);

        let first = tokens.access_token(false, None).await.unwrap();
        let second = tokens.access_token(false, None).await.unwrap();

        assert_eq!(first, "at-1");
        assert_eq!(second, "at-1");
        assert_eq!(
            mock.token_call_count(),
            1,
            "the second call must not hit the network"
        );
    }

    /// The credential store is read to refresh, not for every request.
    #[tokio::test]
    async fn a_cached_token_is_handed_out_without_reading_the_credential_store() {
        let mock = MockLogto::start(vec![TokenReply::ok("at-1", "rt-1", 3600)]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        tokens.access_token(false, None).await.unwrap();
        let after_the_refresh = store.loads.load(Ordering::SeqCst);
        for _ in 0..3 {
            assert_eq!(tokens.access_token(false, None).await.unwrap(), "at-1");
        }

        assert_eq!(store.loads.load(Ordering::SeqCst), after_the_refresh);
    }

    /// The cache entry is backdated by hand rather than with
    /// `tokio::time::pause`/`advance`: under a paused clock, reqwest's
    /// connection setup sees the auto-advancing virtual clock and fails the
    /// real socket round trip instead of completing it.
    #[tokio::test]
    async fn an_expired_cached_token_is_refreshed() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("at-1", "rt-1", 120),
            TokenReply::ok("at-2", "rt-2", 3600),
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store);

        let first = tokens.access_token(false, None).await.unwrap();
        assert_eq!(first, "at-1");

        // As if expires_in - 60s had already passed, while the token's real
        // 120s lifetime has not: a fresh one must still be fetched.
        {
            let mut cache = tokens.cache.lock().unwrap();
            if let Some(entry) = cache.as_mut() {
                entry.expires_at = tokio::time::Instant::now() - Duration::from_secs(1);
            } else {
                panic!("the first call should have populated the cache");
            }
        }
        let second = tokens.access_token(false, None).await.unwrap();

        assert_eq!(second, "at-2");
        assert_eq!(mock.token_call_count(), 2);
    }

    #[tokio::test]
    async fn force_refresh_bypasses_a_still_valid_cache() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("at-1", "rt-1", 3600),
            TokenReply::ok("at-2", "rt-2", 3600),
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store);

        let first = tokens.access_token(false, None).await.unwrap();
        let second = tokens.access_token(true, None).await.unwrap();

        assert_eq!(first, "at-1");
        assert_eq!(
            second, "at-2",
            "force_refresh must not return the cached token"
        );
        assert_eq!(mock.token_call_count(), 2);
    }

    /// The rule the whole struct exists to enforce: the rotated refresh token
    /// is durable before anyone sees the access token that came with it — a
    /// failure on the very next call must not find it missing, and must not
    /// have signed anyone out either (a dropped connection is a network
    /// error, not a refusal).
    #[tokio::test]
    async fn the_rotated_refresh_token_is_saved_before_it_is_ever_returned() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("at-1", "rt-rotated", 3600),
            TokenReply::Drop,
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        let first = tokens.access_token(false, None).await.unwrap();
        assert_eq!(first, "at-1");
        assert_eq!(
            store.written_tokens(),
            vec!["rt-rotated".to_string()],
            "the rotation from the first call must already be saved"
        );

        let second = tokens.access_token(true, None).await;
        assert!(
            second.is_err(),
            "the second call's dropped connection must surface as an error, not a token"
        );
        assert_eq!(
            store.written_tokens(),
            vec!["rt-rotated".to_string()],
            "a later network failure must not have touched what was already saved"
        );
        assert!(
            store.current().is_some(),
            "a network error must not have signed anyone out"
        );
    }

    #[tokio::test]
    async fn a_provider_refusal_clears_the_session() {
        let mock = MockLogto::start(vec![TokenReply::InvalidGrant]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        let err = tokens.access_token(false, None).await.unwrap_err();

        assert!(matches!(err, AuthError::Provider(_)), "{err:?}");
        assert!(
            store.current().is_none(),
            "a provider refusal must clear the stored session"
        );
    }

    #[tokio::test]
    async fn a_5xx_is_a_network_error_and_keeps_the_session() {
        let mock = MockLogto::start(vec![TokenReply::ServerError]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        let err = tokens.access_token(false, None).await.unwrap_err();

        assert!(matches!(err, AuthError::Network(_)), "{err:?}");
        assert!(
            store.current().is_some(),
            "a transient server error must not sign anyone out"
        );
    }

    #[tokio::test]
    async fn an_unreadable_2xx_body_is_a_network_error_and_keeps_the_session() {
        let mock = MockLogto::start(vec![TokenReply::CaptivePortalHtml]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        let err = tokens.access_token(false, None).await.unwrap_err();

        assert!(matches!(err, AuthError::Network(_)), "{err:?}");
        assert!(
            store.current().is_some(),
            "a captive portal or proxy page must not look like a refusal"
        );
    }

    /// A session from before sync existed (or one missing its fields for any
    /// other reason) is refused locally — no discovery fetch, no token
    /// request. The connector must not spend a round trip finding out what
    /// `sync_target` already knows.
    #[tokio::test]
    async fn a_session_missing_sync_fields_is_refused_without_any_network_call() {
        let mock = MockLogto::start(vec![]);
        let mut session = mock.session();
        session.resource = None;
        session.api_url = None;
        let store = Arc::new(FakeStore::with(session));
        let tokens = tokens_for(store);

        let err = tokens.access_token(false, None).await.unwrap_err();

        match err {
            AuthError::NotConfigured(m) => assert!(m.contains("sign in again"), "{m}"),
            other => panic!("expected NotConfigured, got {other:?}"),
        }
        assert_eq!(mock.token_call_count(), 0);
        assert_eq!(mock.discovery_call_count(), 0);
    }

    /// A cache entry belongs to the session it was fetched for. A different
    /// account signing in on this device (or the same account against a
    /// different resource/server) must never be handed the previous
    /// session's token.
    #[tokio::test]
    async fn the_cache_is_not_reused_across_a_different_signed_in_session() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("at-a", "rt-a", 3600),
            TokenReply::ok("at-b", "rt-b", 3600),
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        let first = tokens.access_token(false, None).await.unwrap();
        assert_eq!(first, "at-a");

        let mut session_b = mock.session();
        session_b.subject = "user-2".into();
        // What `commands::sign_in` does: store the new session, then
        // invalidate — which is what the cache relies on.
        store.save(&session_b).unwrap();
        tokens.invalidate();

        let second = tokens.access_token(false, None).await.unwrap();

        assert_eq!(
            second, "at-b",
            "a different session's identity must not reuse the old cache entry"
        );
        assert_eq!(mock.token_call_count(), 2);
    }

    /// Two callers both find a cold cache and both call `access_token(false,
    /// None)` at once. Without `refresh_lock` serializing them, both would
    /// post the same refresh token; the mock scripts exactly that failure
    /// mode as its second reply, which must never be reached.
    #[tokio::test]
    async fn concurrent_cache_misses_are_serialized_into_one_refresh() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("at-1", "rt-1", 3600),
            TokenReply::InvalidGrant, // must never be consumed
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store.clone());

        let (a, b) = tokio::join!(
            tokens.access_token(false, None),
            tokens.access_token(false, None)
        );

        assert_eq!(a.unwrap(), "at-1");
        assert_eq!(b.unwrap(), "at-1");
        assert_eq!(
            mock.token_call_count(),
            1,
            "the second caller must reuse the first refresh's result, not race it"
        );
        assert!(
            store.current().is_some(),
            "a serialized refresh must not have been clobbered by a losing racer"
        );
    }

    /// Two callers both got a `401` on the same now-stale token and both
    /// force a refresh. Only one of them should actually hit the network —
    /// the other must notice the cache already moved past the token it was
    /// rejected for and reuse that instead.
    #[tokio::test]
    async fn two_force_refreshes_for_the_same_rejected_token_share_one_refresh() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("old-token", "rt-1", 3600),
            TokenReply::ok("new-token", "rt-2", 3600),
            TokenReply::InvalidGrant, // must never be consumed
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store);

        let primed = tokens.access_token(false, None).await.unwrap();
        assert_eq!(primed, "old-token");
        assert_eq!(mock.token_call_count(), 1);

        let (a, b) = tokio::join!(
            tokens.access_token(true, Some("old-token")),
            tokens.access_token(true, Some("old-token"))
        );

        assert_eq!(a.unwrap(), "new-token");
        assert_eq!(b.unwrap(), "new-token");
        assert_eq!(
            mock.token_call_count(),
            2,
            "only one of the two racers should have actually refreshed"
        );
    }

    /// The rejected-token shortcut must not hand back a cache entry that has
    /// itself since expired, even though it differs from the rejected token —
    /// an old, expired-in-between entry differing from `rejected` is not
    /// "someone already fixed this", it is just stale in a different way.
    #[tokio::test]
    async fn the_rejected_token_shortcut_does_not_return_an_expired_cache_entry() {
        let mock = MockLogto::start(vec![
            TokenReply::ok("old-token", "rt-1", 3600),
            TokenReply::ok("newer-but-expired", "rt-2", 3600),
            TokenReply::ok("fresh-token", "rt-3", 3600),
        ]);
        let store = Arc::new(FakeStore::with(mock.session()));
        let tokens = tokens_for(store);

        let primed = tokens.access_token(false, None).await.unwrap();
        assert_eq!(primed, "old-token");

        // Simulate: another caller already refreshed past "old-token", but
        // what it got has itself since gone stale (a very short-lived token,
        // a long pause before this caller got the lock, ...).
        let refreshed = tokens.access_token(true, None).await.unwrap();
        assert_eq!(refreshed, "newer-but-expired");
        {
            let mut cache = tokens.cache.lock().unwrap();
            if let Some(entry) = cache.as_mut() {
                entry.expires_at = tokio::time::Instant::now() - Duration::from_secs(1);
            } else {
                panic!("expected a cache entry after a successful refresh");
            }
        }

        let third = tokens.access_token(true, Some("old-token")).await.unwrap();

        assert_eq!(
            third, "fresh-token",
            "an expired cache entry must not be returned by the shortcut just because it differs from the rejected token"
        );
        assert_eq!(mock.token_call_count(), 3);
    }
}
