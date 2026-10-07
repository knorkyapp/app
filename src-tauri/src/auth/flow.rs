//! Building the authorization request, and redeeming what comes back.

use serde::Deserialize;

use super::discovery::Discovery;
use super::pkce::Pkce;
use super::session::{Session, SessionStore};
use super::AuthError;

/// What the app was configured with. Comes from the settings store, not from
/// a constant: a self-hoster points it at their own Logto.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    /// Logto's `ENDPOINT`, e.g. `http://localhost:3001`.
    pub endpoint: String,
    /// The Native application's id, from the Logto console.
    pub client_id: String,
    /// The API resource, e.g. `https://api.example.com`. Without a requested
    /// resource Logto issues an opaque token the Rust service cannot verify on
    /// its own, so this is not optional.
    pub resource: String,
    /// Where the data server lives. Stored on the session at sign-in
    /// alongside `resource` — the sync connector needs an address to send
    /// requests to, not just the name the token was issued for.
    pub api_url: String,
}

/// The scopes every sign-in requests.
///
/// `offline_access` is the one that is easy to omit and expensive to debug:
/// without it the refresh token is bound to the user session, which expires
/// after 14 days regardless of the refresh token's own lifetime. Raising the
/// lifetime alone does nothing.
pub const SCOPES: &str = "openid profile email offline_access";

/// Which page of the login server the browser opens on: signing in, or
/// creating an account. Logto reads `first_screen`; a provider that does not
/// know it ignores it and shows its usual page. Sent by the app as
/// `"sign-in"` / `"register"`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FirstScreen {
    #[default]
    SignIn,
    Register,
}

/// The URL to open in the **system browser**. Never an embedded webview: the
/// user cannot check the address bar in one, and a webview shares no session
/// with the browser they already trust.
pub fn authorize_url(
    discovery: &Discovery,
    config: &Config,
    pkce: &Pkce,
    state: &str,
    redirect_uri: &str,
    screen: FirstScreen,
) -> String {
    let mut url = discovery.authorization_endpoint.clone();
    url.push(if url.contains('?') { '&' } else { '?' });
    let params = [
        ("client_id", config.client_id.as_str()),
        ("response_type", "code"),
        ("scope", SCOPES),
        ("resource", config.resource.as_str()),
        ("redirect_uri", redirect_uri),
        ("code_challenge", pkce.challenge.as_str()),
        ("code_challenge_method", Pkce::METHOD),
        ("state", state),
        // Without this a second sign-in silently reuses the browser's existing
        // Logto session, so "switch account" would not offer a choice.
        ("prompt", "consent"),
    ];
    url.push_str(&encode_query(&params));
    if screen == FirstScreen::Register {
        url.push('&');
        url.push_str(&encode_query(&[("first_screen", "register")]));
    }
    url
}

fn encode_query(params: &[(&str, &str)]) -> String {
    params
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

/// Percent-encodes everything outside RFC 3986's unreserved set. Deliberately
/// strict: encoding a character that did not need it is harmless, leaving one
/// unencoded that did is a broken request.
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for byte in s.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(*byte as char)
            }
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

/// The token endpoint's response. `refresh_token` is absent when the provider
/// chose not to rotate, which Logto does not do for public clients — but the
/// absence must still be handled rather than unwrapped.
#[derive(Debug, Clone, Deserialize)]
pub struct TokenResponse {
    /// Read by [`super::access::LogtoTokens`] — the whole reason a refresh
    /// runs at all.
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub id_token: Option<String>,
    /// How long `access_token` is good for. [`super::access::LogtoTokens`]
    /// caches until 60 seconds before this, and assumes 3600 when the
    /// provider omits it.
    #[serde(default)]
    pub expires_in: Option<i64>,
}

/// Form body for redeeming an authorization code.
pub fn code_exchange_form<'a>(
    config: &'a Config,
    code: &'a str,
    redirect_uri: &'a str,
    verifier: &'a str,
) -> Vec<(&'static str, String)> {
    vec![
        ("grant_type", "authorization_code".to_string()),
        ("client_id", config.client_id.clone()),
        ("code", code.to_string()),
        ("redirect_uri", redirect_uri.to_string()),
        ("code_verifier", verifier.to_string()),
        ("resource", config.resource.clone()),
    ]
}

/// Form body for a refresh.
pub fn refresh_form(config: &Config, refresh_token: &str) -> Vec<(&'static str, String)> {
    vec![
        ("grant_type", "refresh_token".to_string()),
        ("client_id", config.client_id.clone()),
        ("refresh_token", refresh_token.to_string()),
        ("resource", config.resource.clone()),
        // Asked for again so the refreshed access token carries the same
        // scopes. Logto narrows silently otherwise.
        ("scope", SCOPES.to_string()),
    ]
}

/// Applies a token response to a stored session, **persisting the rotated
/// refresh token before returning it**.
///
/// This ordering is the whole point of the function. Logto invalidates the old
/// refresh token the moment it issues a new one, so a crash between "used" and
/// "saved" leaves the app holding a token the server has already forgotten —
/// a silent sign-out with no way back except signing in again.
pub fn persist_rotation(
    store: &dyn SessionStore,
    session: &Session,
    tokens: &TokenResponse,
) -> Result<Session, AuthError> {
    let updated = match &tokens.refresh_token {
        Some(rotated) => session.with_refresh_token(rotated),
        // The provider kept the old one. Nothing to persist, but returning the
        // session unchanged keeps the caller's single code path.
        None => session.clone(),
    };
    store.save(&updated)?;
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::super::session::test_support::FakeStore;
    use super::*;

    fn discovery() -> Discovery {
        serde_json::from_str(
            r#"{
              "issuer":"http://localhost:3001/oidc",
              "authorization_endpoint":"http://localhost:3001/oidc/auth",
              "token_endpoint":"http://localhost:3001/oidc/token",
              "jwks_uri":"http://localhost:3001/oidc/jwks",
              "id_token_signing_alg_values_supported":["ES384"],
              "code_challenge_methods_supported":["S256"]
            }"#,
        )
        .unwrap()
    }

    fn config() -> Config {
        Config {
            endpoint: "http://localhost:3001".into(),
            client_id: "native-app".into(),
            resource: "https://api.example.com".into(),
            api_url: "https://api.example.com".into(),
        }
    }

    fn session() -> Session {
        Session {
            endpoint: "http://localhost:3001".into(),
            client_id: "native-app".into(),
            subject: "user-1".into(),
            email: None,
            name: None,
            refresh_token: "old".into(),
            resource: Some("https://api.example.com".into()),
            api_url: Some("https://api.example.com".into()),
        }
    }

    fn pkce() -> Pkce {
        Pkce {
            verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into(),
            challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM".into(),
        }
    }

    #[test]
    fn the_authorize_url_carries_everything_the_flow_needs() {
        let url = authorize_url(
            &discovery(),
            &config(),
            &pkce(),
            "st4te",
            "http://127.0.0.1:49152/callback",
            FirstScreen::SignIn,
        );
        assert!(url.starts_with("http://localhost:3001/oidc/auth?"), "{url}");
        for expected in [
            "client_id=native-app",
            "response_type=code",
            "code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            "code_challenge_method=S256",
            "state=st4te",
        ] {
            assert!(url.contains(expected), "missing {expected} in {url}");
        }
    }

    /// The scope that is easy to drop and expensive to debug. Without it the
    /// refresh token dies with the user session after 14 days.
    #[test]
    fn the_authorize_url_requests_offline_access() {
        let url = authorize_url(
            &discovery(),
            &config(),
            &pkce(),
            "s",
            "http://127.0.0.1:1/callback",
            FirstScreen::SignIn,
        );
        assert!(url.contains("offline_access"), "{url}");
    }

    /// Without a requested resource Logto issues an opaque token the Rust
    /// service cannot verify on its own.
    #[test]
    fn the_authorize_url_requests_the_api_resource() {
        let url = authorize_url(
            &discovery(),
            &config(),
            &pkce(),
            "s",
            "http://127.0.0.1:1/callback",
            FirstScreen::SignIn,
        );
        assert!(
            url.contains("resource=https%3A%2F%2Fapi.example.com"),
            "{url}"
        );
    }

    /// A redirect URI that is not encoded arrives truncated at the `?` and the
    /// server rejects it as unregistered.
    #[test]
    fn the_redirect_uri_is_percent_encoded() {
        let url = authorize_url(
            &discovery(),
            &config(),
            &pkce(),
            "s",
            "http://127.0.0.1:49152/callback",
            FirstScreen::SignIn,
        );
        assert!(
            url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A49152%2Fcallback"),
            "{url}"
        );
    }

    /// "Create an account" opens Logto on its registration page; a plain
    /// sign-in asks for no particular page.
    #[test]
    fn the_registration_screen_is_asked_for_only_when_creating_an_account() {
        let register = authorize_url(
            &discovery(),
            &config(),
            &pkce(),
            "s",
            "http://127.0.0.1:1/callback",
            FirstScreen::Register,
        );
        assert!(register.contains("first_screen=register"), "{register}");
        let sign_in = authorize_url(
            &discovery(),
            &config(),
            &pkce(),
            "s",
            "http://127.0.0.1:1/callback",
            FirstScreen::SignIn,
        );
        assert!(!sign_in.contains("first_screen"), "{sign_in}");
    }

    #[test]
    fn an_authorization_endpoint_that_already_has_a_query_gets_an_ampersand() {
        let mut d = discovery();
        d.authorization_endpoint = "https://example.test/auth?tenant=a".into();
        let url = authorize_url(
            &d,
            &config(),
            &pkce(),
            "s",
            "http://127.0.0.1:1/callback",
            FirstScreen::SignIn,
        );
        assert!(
            url.starts_with("https://example.test/auth?tenant=a&"),
            "{url}"
        );
    }

    #[test]
    fn the_code_exchange_form_sends_the_verifier_not_the_challenge() {
        let form = code_exchange_form(
            &config(),
            "the-code",
            "http://127.0.0.1:1/callback",
            "v3rif13r",
        );
        let get = |k: &str| {
            form.iter()
                .find(|(key, _)| *key == k)
                .map(|(_, v)| v.clone())
        };
        assert_eq!(get("grant_type").as_deref(), Some("authorization_code"));
        assert_eq!(get("code").as_deref(), Some("the-code"));
        assert_eq!(get("code_verifier").as_deref(), Some("v3rif13r"));
        // The redirect URI is sent again and must match the one used at the
        // authorization endpoint, or the exchange is refused.
        assert_eq!(
            get("redirect_uri").as_deref(),
            Some("http://127.0.0.1:1/callback")
        );
    }

    #[test]
    fn the_refresh_form_re_requests_the_scopes_and_the_resource() {
        let form = refresh_form(&config(), "r3fr35h");
        let has = |k: &str, v: &str| form.iter().any(|(key, val)| *key == k && val == v);
        assert!(has("grant_type", "refresh_token"));
        assert!(has("refresh_token", "r3fr35h"));
        assert!(has("resource", "https://api.example.com"));
        assert!(has("scope", SCOPES));
    }

    /// Refresh tokens are single-use and rotate: persist the rotated token
    /// before using it.
    #[test]
    fn a_rotated_refresh_token_is_persisted() {
        let store = FakeStore::with(session());
        let tokens = TokenResponse {
            access_token: "at".into(),
            refresh_token: Some("new".into()),
            id_token: None,
            expires_in: Some(3600),
        };

        let updated = persist_rotation(&store, &session(), &tokens).unwrap();

        assert_eq!(updated.refresh_token, "new");
        assert_eq!(
            store.current().unwrap().refresh_token,
            "new",
            "the rotated token must be in the store, not only in the return value"
        );
        assert_eq!(store.written_tokens(), vec!["new".to_string()]);
    }

    /// And if persisting fails, the caller must not get a session back that it
    /// would go on to use — the old token is already dead server-side, so
    /// carrying on would fail later, somewhere less obvious.
    #[test]
    fn a_failed_persist_fails_the_rotation() {
        let store = FakeStore::with(session());
        *store.fail_next_save.lock().unwrap() = true;
        let tokens = TokenResponse {
            access_token: "at".into(),
            refresh_token: Some("new".into()),
            id_token: None,
            expires_in: None,
        };

        assert!(persist_rotation(&store, &session(), &tokens).is_err());
        assert_eq!(
            store.current().unwrap().refresh_token,
            "old",
            "a failed save must not have half-applied"
        );
    }

    /// A provider that does not rotate must not blank the stored token.
    #[test]
    fn a_response_without_a_new_refresh_token_keeps_the_old_one() {
        let store = FakeStore::with(session());
        let tokens = TokenResponse {
            access_token: "at".into(),
            refresh_token: None,
            id_token: None,
            expires_in: None,
        };

        let updated = persist_rotation(&store, &session(), &tokens).unwrap();
        assert_eq!(updated.refresh_token, "old");
        assert_eq!(store.current().unwrap().refresh_token, "old");
    }
}
