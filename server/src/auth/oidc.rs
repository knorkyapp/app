//! Verifies a Logto access token against the issuer's discovered key set.
//!
//! `iss` is compared verbatim against the configured issuer. The signing
//! algorithm is taken from the matched JWK — its own `alg` if present, else
//! derived from `kty`/`crv` — never from the token's header alone (that would
//! let an attacker pick the algorithm) and never from the discovery
//! document's `id_token_signing_alg_values_supported`, which describes ID
//! tokens, not access tokens. Either way the result is allow-listed to
//! ES256, ES384 and RS256.
//!
//! Keys are cached by `kid`. An unknown `kid` triggers at most one refetch of
//! the JWKS per [`Verifier`]'s cooldown, however many requests present it in
//! the meantime or how many arrive concurrently — refreshes are serialized
//! and re-check the cache and the cooldown after acquiring the lock, so a
//! flood of requests for the same unknown `kid` shares a single fetch. A
//! failed fetch still starts the cooldown: an unreachable issuer is retried
//! at the cooldown's rate, not hammered on every request.

use std::sync::RwLock;
use std::time::{Duration, Instant};

use jsonwebtoken::jwk::{AlgorithmParameters, EllipticCurve, Jwk, JwkSet, PublicKeyUse};
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use reqwest::{Client, Url};
use serde::Deserialize;
use tokio::sync::Mutex as AsyncMutex;

/// An unknown `kid` triggers at most one refetch of the JWKS per interval,
/// whether that refetch succeeds or fails. Short enough that a real rotation
/// is picked up quickly; long enough that a probing flood, or an issuer
/// outage, can't turn into a fetch storm.
const DEFAULT_REFETCH_COOLDOWN: Duration = Duration::from_secs(10);

/// Algorithms this service accepts, however a matched JWK describes itself.
const ALLOWED_ALGORITHMS: [Algorithm; 3] = [Algorithm::ES256, Algorithm::ES384, Algorithm::RS256];

/// A `reqwest::Client` tuned for talking to an OIDC issuer: a short connect
/// timeout so an unreachable host fails fast, and a bounded total timeout so
/// a connected-but-silent one can't hang a request forever. Every `verify`
/// call — ultimately, every request through `AuthUser` — must return in
/// bounded time even when Logto is down or unreachable.
pub fn default_http_client() -> Client {
    Client::builder()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(5))
        .build()
        .expect("building the OIDC HTTP client")
}

/// Why a token failed verification. Never carries the token itself — only
/// descriptions safe to log or, generalized, to hand back to the caller.
#[derive(Debug)]
pub enum AuthError {
    /// No bearer token was presented.
    Missing,
    /// The token failed a validation rule: bad signature, wrong `aud`/`iss`,
    /// expired, not yet valid, an unknown `kid` even after a refetch, or an
    /// algorithm outside the allow-list.
    Invalid(String),
    /// The discovery document or JWKS could not be fetched or parsed, or the
    /// discovery document didn't describe the configured issuer. This is an
    /// outage or a misconfiguration, not a bad token — a caller should treat
    /// it as temporarily unavailable, not as a rejected sign-in.
    Upstream(String),
}

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    jwks_uri: String,
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
    /// Read leniently by [`scopes`]: a token is never refused for its shape.
    #[serde(default)]
    scope: Option<serde_json::Value>,
}

/// The scopes a `scope` claim names: a string is space-separated, as OAuth
/// 2.0 defines it; a list holds one scope per string (some issuers send
/// that); anything else, or no claim, means no scopes.
fn scopes(claim: Option<serde_json::Value>) -> Vec<String> {
    match claim {
        Some(serde_json::Value::String(scope)) => {
            scope.split_whitespace().map(str::to_string).collect()
        }
        Some(serde_json::Value::Array(items)) => items
            .into_iter()
            .filter_map(|item| match item {
                serde_json::Value::String(scope) => Some(scope),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// What a verified token says about its bearer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedToken {
    pub sub: String,
    pub scopes: Vec<String>,
}

struct Cache {
    /// Discovered once from the issuer's discovery document and kept for the
    /// verifier's lifetime — it does not change when a `kid` rotates.
    jwks_uri: Option<String>,
    keys: JwkSet,
    /// When a refresh was last *attempted* — set before the fetch runs, so a
    /// failed attempt still starts the cooldown.
    last_fetch: Option<Instant>,
    /// The reason the *last* refresh attempt failed, if it did — cleared on
    /// a successful one. Lets a cache miss inside the cooldown window tell
    /// "the issuer is down" (answer `Upstream`/503) apart from "this `kid`
    /// is genuinely bogus" (answer `Invalid`/401): without this, every
    /// request after the first in an outage would fall straight through to
    /// "unknown key id" and read to a client as a rejected sign-in.
    last_error: Option<String>,
}

/// Verifies Logto access tokens: fetches (and caches) the issuer's discovery
/// document and JWKS, matches the token's `kid`, and checks its signature,
/// `exp`, `nbf`, `iss` and `aud`.
pub struct Verifier {
    issuer: String,
    audience: String,
    /// Replaces the issuer's origin for *fetching* the discovery document and
    /// JWKS only; `iss` is still checked against `issuer` verbatim.
    fetch_base: Option<String>,
    http: Client,
    refetch_cooldown: Duration,
    cache: RwLock<Cache>,
    /// Serializes refreshes: concurrent callers that all miss the cache on
    /// the same rotation queue here rather than each firing their own fetch.
    refresh_lock: AsyncMutex<()>,
}

impl Verifier {
    pub fn new(
        issuer: String,
        audience: String,
        fetch_base: Option<String>,
        http: Client,
    ) -> Verifier {
        Verifier {
            issuer,
            audience,
            fetch_base,
            http,
            refetch_cooldown: DEFAULT_REFETCH_COOLDOWN,
            cache: RwLock::new(Cache {
                jwks_uri: None,
                keys: JwkSet { keys: Vec::new() },
                last_fetch: None,
                last_error: None,
            }),
            refresh_lock: AsyncMutex::new(()),
        }
    }

    /// Overrides the default refetch cooldown. Exposed so tests can observe
    /// cooldown behavior (both "refetches after it elapses" and "doesn't
    /// refetch before it does") without a real multi-second wait.
    pub fn with_refetch_cooldown(mut self, cooldown: Duration) -> Verifier {
        self.refetch_cooldown = cooldown;
        self
    }

    /// Verifies `token` and returns its `sub` claim.
    pub async fn verify(&self, token: &str) -> Result<String, AuthError> {
        Ok(self.verify_token(token).await?.sub)
    }

    /// Verifies `token` and returns its `sub` claim and scopes.
    pub async fn verify_token(&self, token: &str) -> Result<VerifiedToken, AuthError> {
        let header = decode_header(token).map_err(|err| AuthError::Invalid(err.to_string()))?;
        let kid = header
            .kid
            .ok_or_else(|| AuthError::Invalid("token has no kid".to_string()))?;

        let jwk = self.ensure_key(&kid).await?;

        let algorithm = algorithm_for_jwk(&jwk)?;
        let decoding_key =
            DecodingKey::from_jwk(&jwk).map_err(|err| AuthError::Invalid(err.to_string()))?;

        let mut validation = Validation::new(algorithm);
        // 60s of clock-skew tolerance on `exp`/`nbf`, matching jsonwebtoken's
        // own default — spelled out here so it reads as a deliberate choice.
        validation.leeway = 60;
        validation.validate_nbf = true;
        validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        validation.set_audience(&[self.audience.as_str()]);
        validation.set_issuer(&[self.issuer.as_str()]);

        let data = decode::<Claims>(token, &decoding_key, &validation)
            .map_err(|err| AuthError::Invalid(err.to_string()))?;

        Ok(VerifiedToken {
            sub: data.claims.sub,
            scopes: scopes(data.claims.scope),
        })
    }

    /// The JWK for `kid`, refreshing the JWKS if it isn't cached yet.
    ///
    /// A cache miss acquires `refresh_lock`, then re-checks both the cache
    /// and the cooldown *after* acquiring it: a caller that arrives while
    /// another is already refreshing waits for that refresh and reuses its
    /// result instead of starting a redundant one, and a caller that arrives
    /// just after a refresh completed sees its result rather than treating a
    /// now-stale "due" check as still open.
    ///
    /// A miss that lands inside the cooldown window *after a failed attempt*
    /// does not retry — the cooldown still applies — but it also must not
    /// silently read as "unknown key id": every request in that window would
    /// answer `401`, which a client reads as "your sign-in is bad" and acts
    /// on by logging the user out. It answers [`AuthError::Upstream`]
    /// instead, reusing the failed attempt's own reason.
    async fn ensure_key(&self, kid: &str) -> Result<Jwk, AuthError> {
        if let Some(jwk) = self.find_key(kid) {
            return Ok(jwk);
        }

        let _permit = self.refresh_lock.lock().await;

        if let Some(jwk) = self.find_key(kid) {
            return Ok(jwk);
        }

        let (due, last_error) = {
            let cache = self
                .cache
                .read()
                .expect("the verifier's cache lock was poisoned");
            let due = match cache.last_fetch {
                None => true,
                Some(at) => at.elapsed() >= self.refetch_cooldown,
            };
            (due, cache.last_error.clone())
        };

        if due {
            self.refresh().await?;
        } else if let Some(reason) = last_error {
            // Still cooling down since a failed attempt: we don't know
            // whether this `kid` is genuinely bogus or just unreachable
            // right now. Treat it as the latter.
            return Err(AuthError::Upstream(reason));
        }

        self.find_key(kid)
            .ok_or_else(|| AuthError::Invalid(format!("unknown key id {kid:?}")))
    }

    fn find_key(&self, kid: &str) -> Option<Jwk> {
        self.cache
            .read()
            .expect("the verifier's cache lock was poisoned")
            .keys
            .find(kid)
            .cloned()
    }

    /// Fetches the JWKS (discovering it first if needed) and replaces the
    /// cached key set with its signature-use keys.
    ///
    /// Records the attempt *before* fetching, so a failed fetch also starts
    /// the cooldown — an unreachable issuer is retried at the cooldown's
    /// rate, not on every request that names an unknown `kid`. Also records
    /// *whether* it failed and why (see [`Cache::last_error`]), clearing it
    /// on success — this is what lets [`Verifier::ensure_key`] tell an
    /// outage apart from a bogus `kid` for the rest of the cooldown window.
    async fn refresh(&self) -> Result<(), AuthError> {
        {
            let mut cache = self
                .cache
                .write()
                .expect("the verifier's cache lock was poisoned");
            cache.last_fetch = Some(Instant::now());
        }

        match self.fetch_signing_keys().await {
            Ok(signing_keys) => {
                let mut cache = self
                    .cache
                    .write()
                    .expect("the verifier's cache lock was poisoned");
                cache.keys = JwkSet { keys: signing_keys };
                cache.last_error = None;
                Ok(())
            }
            Err(err) => {
                let mut cache = self
                    .cache
                    .write()
                    .expect("the verifier's cache lock was poisoned");
                if let AuthError::Upstream(reason) = &err {
                    cache.last_error = Some(reason.clone());
                }
                Err(err)
            }
        }
    }

    /// Discovers the JWKS (if not already cached) and fetches it. The
    /// discovery-issuer mismatch check lives inside `jwks_uri`, so it flows
    /// through here — and so through `refresh`'s `last_error` bookkeeping —
    /// the same way a plain fetch failure would.
    async fn fetch_signing_keys(&self) -> Result<Vec<Jwk>, AuthError> {
        let jwks_uri = self.jwks_uri().await?;
        let fetch_url = rewrite_origin(&jwks_uri, self.fetch_base.as_deref())?;
        let keys: JwkSet = self
            .http
            .get(fetch_url)
            .send()
            .await
            .map_err(|err| AuthError::Upstream(format!("fetching the JWKS: {err}")))?
            .error_for_status()
            .map_err(|err| AuthError::Upstream(format!("the JWKS endpoint: {err}")))?
            .json()
            .await
            .map_err(|err| AuthError::Upstream(format!("parsing the JWKS: {err}")))?;

        Ok(keys.keys.into_iter().filter(is_signing_key).collect())
    }

    /// The issuer's `jwks_uri`, discovered once and cached for the life of
    /// the verifier. Fails (as [`AuthError::Upstream`]) if the discovery
    /// document reports a different issuer than configured — that's either a
    /// serious misconfiguration or a spoofed endpoint, either way not
    /// something to silently trust.
    async fn jwks_uri(&self) -> Result<String, AuthError> {
        let cached = self
            .cache
            .read()
            .expect("the verifier's cache lock was poisoned")
            .jwks_uri
            .clone();
        if let Some(uri) = cached {
            return Ok(uri);
        }

        // A trailing slash on the configured issuer would otherwise double up
        // here (`…/oidc//.well-known/…`); `iss` validation below still
        // compares the configured value verbatim, untrimmed.
        let issuer_for_discovery = self.issuer.trim_end_matches('/');
        let discovery_url = format!("{issuer_for_discovery}/.well-known/openid-configuration");
        let fetch_url = rewrite_origin(&discovery_url, self.fetch_base.as_deref())?;
        let discovery: Discovery = self
            .http
            .get(fetch_url)
            .send()
            .await
            .map_err(|err| AuthError::Upstream(format!("fetching the discovery document: {err}")))?
            .error_for_status()
            .map_err(|err| AuthError::Upstream(format!("the discovery endpoint: {err}")))?
            .json()
            .await
            .map_err(|err| AuthError::Upstream(format!("parsing the discovery document: {err}")))?;

        if discovery.issuer.trim_end_matches('/') != issuer_for_discovery {
            tracing::error!(
                configured = %self.issuer,
                reported = ?discovery.issuer,
                "the issuer's discovery document reports a different issuer than configured"
            );
            return Err(AuthError::Upstream(format!(
                "the discovery document reports issuer {:?}, but OIDC_ISSUER is {:?}",
                discovery.issuer, self.issuer
            )));
        }

        let mut cache = self
            .cache
            .write()
            .expect("the verifier's cache lock was poisoned");
        cache.jwks_uri = Some(discovery.jwks_uri.clone());
        Ok(discovery.jwks_uri)
    }
}

/// Keys published only for encryption (`"use": "enc"`) must never be handed
/// to `DecodingKey::from_jwk` for signature verification. Absent `use` is
/// fine — plenty of real-world JWKS entries omit it.
fn is_signing_key(jwk: &Jwk) -> bool {
    matches!(
        jwk.common.public_key_use,
        None | Some(PublicKeyUse::Signature)
    )
}

/// The signing algorithm for `jwk`, allow-listed to ES256, ES384 and RS256.
fn algorithm_for_jwk(jwk: &Jwk) -> Result<Algorithm, AuthError> {
    let algorithm = match jwk.common.key_algorithm {
        Some(key_algorithm) => Algorithm::try_from(key_algorithm)
            .map_err(|_| AuthError::Invalid("unsupported key algorithm".to_string()))?,
        None => match &jwk.algorithm {
            AlgorithmParameters::EllipticCurve(params) => match params.curve {
                EllipticCurve::P256 => Algorithm::ES256,
                EllipticCurve::P384 => Algorithm::ES384,
                _ => return Err(AuthError::Invalid("unsupported curve".to_string())),
            },
            AlgorithmParameters::RSA(_) => Algorithm::RS256,
            _ => return Err(AuthError::Invalid("unsupported key type".to_string())),
        },
    };

    if ALLOWED_ALGORITHMS.contains(&algorithm) {
        Ok(algorithm)
    } else {
        Err(AuthError::Invalid("algorithm not allowed".to_string()))
    }
}

/// Replaces `original`'s scheme, host and port with `fetch_base`'s, keeping
/// its path and query. A no-op when `fetch_base` is `None`.
fn rewrite_origin(original: &str, fetch_base: Option<&str>) -> Result<String, AuthError> {
    let Some(base) = fetch_base else {
        return Ok(original.to_string());
    };

    let original_url = Url::parse(original)
        .map_err(|err| AuthError::Upstream(format!("invalid URL {original}: {err}")))?;
    let mut base_url = Url::parse(base)
        .map_err(|err| AuthError::Upstream(format!("invalid OIDC_FETCH_BASE {base}: {err}")))?;
    base_url.set_path(original_url.path());
    base_url.set_query(original_url.query());
    Ok(base_url.to_string())
}

#[cfg(test)]
#[path = "oidc_tests.rs"]
mod tests;
