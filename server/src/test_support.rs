//! Test-only scaffolding behind the `test-support` feature: an in-process
//! mock OIDC issuer good enough to exercise `auth::oidc::Verifier`, and
//! `spawn_app`, which runs the full router on a random port for HTTP-level
//! tests. Never compiled into the real binary — see the `test-support`
//! feature and the self-dependency in `[dev-dependencies]` in `Cargo.toml`.

use std::net::SocketAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, RwLock};

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use jsonwebtoken::jwk::{
    AlgorithmParameters, CommonParameters, EllipticCurve, EllipticCurveKeyParameters,
    EllipticCurveKeyType, Jwk, JwkSet, KeyAlgorithm, PublicKeyUse,
};
use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use p384::ecdsa::SigningKey;
use p384::elliptic_curve::Generate;
use p384::pkcs8::EncodePrivateKey;
use p384::SecretKey;
use serde::Serialize;
use serde_json::json;
use tokio::task::JoinHandle;

use crate::Config;

/// Runs the full app — migrations included — on `config.bind`, for
/// HTTP-level tests. `127.0.0.1:0` (what the suite's own `test_config` sets)
/// picks a random port; the two-device end-to-end test in `src-tauri` binds
/// a fixed one, because the PowerSync container fetches this app's key set
/// from an address fixed in its configuration. Returns once the listener is
/// bound. The server runs until the returned handle is aborted or the
/// runtime shuts down — dropping the handle does not stop it.
pub async fn spawn_app(config: Config) -> (SocketAddr, JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind(&config.bind)
        .await
        .expect("binding the test app's listener");
    spawn_app_on(config, listener).await
}

/// Like [`spawn_app`], on a listener the caller has already bound — for a
/// test whose configuration must name the port (`MCP_RESOURCE` does): it
/// binds port 0 first and keeps the socket, so no other test can take the
/// port between learning it and serving on it.
pub async fn spawn_app_on(
    config: Config,
    listener: tokio::net::TcpListener,
) -> (SocketAddr, JoinHandle<()>) {
    let state = crate::build_state(&config)
        .await
        .expect("building app state for the test app");
    let router = crate::app::router(state);

    let addr = listener.local_addr().expect("the test app's bound address");

    let handle = tokio::spawn(async move {
        // Must match `serve`'s `into_make_service_with_connect_info`: the
        // governor's default key extractor reads the peer IP from
        // `ConnectInfo`, which only this connect-info-aware `MakeService`
        // supplies — otherwise every request fails with "Unable to extract
        // key".
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .expect("the test app's server");
    });

    (addr, handle)
}

/// A fresh PowerSync signing key, in the form `SYNC_SIGNING_KEY` takes
/// (base64 of a PKCS#8 PEM P-256 private key) — what `sync-api gen-key`
/// prints. For a test that needs PowerSync itself to verify what this app
/// mints, so no key is ever shared with a real deployment.
pub fn fresh_signing_key() -> String {
    use p256::elliptic_curve::Generate as _;
    use p256::pkcs8::EncodePrivateKey as _;
    let pem = p256::SecretKey::generate()
        .to_pkcs8_pem(Default::default())
        .expect("encoding a freshly generated P-256 key as PKCS#8 PEM");
    base64::engine::general_purpose::STANDARD.encode(pem.as_bytes())
}

/// The `kid` of a JWK the mock always includes in its JWKS alongside the real
/// signing key, marked `"use": "enc"` — proves a verifier never matches a
/// non-signature key even when its `kid` is exactly what's asked for.
pub const DECOY_ENCRYPTION_KID: &str = "mock-decoy-enc-key";

/// An in-process stand-in for Logto's discovery and JWKS endpoints, signing
/// with an ES384 key the way Logto 1.43 actually does.
pub struct MockIssuer {
    /// The issuer's own address — used both as the base for its routes and
    /// as the `iss` it signs into tokens and reports in its discovery
    /// document, exactly like a real issuer describing itself.
    base_url: String,
    /// The bound `scheme://host:port`, with no path — what `OIDC_FETCH_BASE`
    /// is shaped like in `docker-compose.yml`.
    origin: String,
    key: Arc<RwLock<MockKey>>,
    jwks_fetches: Arc<AtomicUsize>,
    discovery_fetches: Arc<AtomicUsize>,
    discovery_issuer_override: Arc<RwLock<Option<String>>>,
    _server: JoinHandle<()>,
}

struct MockKey {
    kid: String,
    signing_key: SigningKey,
}

#[derive(Clone)]
struct MockState {
    key: Arc<RwLock<MockKey>>,
    jwks_fetches: Arc<AtomicUsize>,
    discovery_fetches: Arc<AtomicUsize>,
    base_url: String,
    discovery_issuer_override: Arc<RwLock<Option<String>>>,
}

impl MockIssuer {
    pub async fn start() -> MockIssuer {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binding the mock issuer's listener");
        let addr = listener
            .local_addr()
            .expect("the mock issuer's bound address");
        let origin = format!("http://{addr}");
        let base_url = format!("{origin}/oidc");

        let key = Arc::new(RwLock::new(generate_key(1)));
        let jwks_fetches = Arc::new(AtomicUsize::new(0));
        let discovery_fetches = Arc::new(AtomicUsize::new(0));
        let discovery_issuer_override = Arc::new(RwLock::new(None));

        let state = MockState {
            key: key.clone(),
            jwks_fetches: jwks_fetches.clone(),
            discovery_fetches: discovery_fetches.clone(),
            base_url: base_url.clone(),
            discovery_issuer_override: discovery_issuer_override.clone(),
        };

        let router = Router::new()
            .route("/oidc/.well-known/openid-configuration", get(discovery))
            .route("/oidc/jwks", get(jwks))
            .with_state(state);

        let server = tokio::spawn(async move {
            axum::serve(listener, router)
                .await
                .expect("the mock issuer's server");
        });

        MockIssuer {
            base_url,
            origin,
            key,
            jwks_fetches,
            discovery_fetches,
            discovery_issuer_override,
            _server: server,
        }
    }

    /// The issuer's address, e.g. `http://127.0.0.1:54321/oidc` — pass this
    /// as `Verifier::new`'s `issuer` in most tests.
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// The issuer's bound origin with no path — pass this as `Verifier::new`'s
    /// `fetch_base` when a test needs to exercise that rewrite.
    pub fn origin(&self) -> &str {
        &self.origin
    }

    /// The `kid` of the key currently signing tokens.
    pub fn current_kid(&self) -> String {
        self.key
            .read()
            .expect("the mock issuer's key lock was poisoned")
            .kid
            .clone()
    }

    /// The current signing key's public point, SEC1-encoded (`0x04 || X ||
    /// Y`) — exactly the bytes `jsonwebtoken::DecodingKey::from_jwk` holds
    /// for an EC key. A classic algorithm-confusion attack re-signs a token
    /// with `alg: HS256` using these bytes as the HMAC secret, betting the
    /// verifier trusts the header's `alg` instead of the matched JWK's; this
    /// is here so `tests/auth.rs` can mount exactly that attack.
    pub fn current_public_key_sec1(&self) -> Vec<u8> {
        let key = self
            .key
            .read()
            .expect("the mock issuer's key lock was poisoned");
        key.signing_key
            .verifying_key()
            .to_sec1_point(false)
            .as_bytes()
            .to_vec()
    }

    /// How many times `/oidc/jwks` has been fetched.
    pub fn jwks_fetch_count(&self) -> usize {
        self.jwks_fetches.load(Ordering::SeqCst)
    }

    /// How many times the discovery document has been fetched.
    pub fn discovery_fetch_count(&self) -> usize {
        self.discovery_fetches.load(Ordering::SeqCst)
    }

    /// The `kid` a verifier must never match to a usable key — see
    /// [`DECOY_ENCRYPTION_KID`].
    pub fn decoy_encryption_kid(&self) -> &'static str {
        DECOY_ENCRYPTION_KID
    }

    /// Starts signing with a fresh key under a new `kid` — anyone who cached
    /// the old key set now finds the current `kid` unknown.
    pub fn rotate(&self) {
        let mut key = self
            .key
            .write()
            .expect("the mock issuer's key lock was poisoned");
        let next_kid: usize = key.kid.trim_start_matches("mock-key-").parse().unwrap_or(0) + 1;
        *key = generate_key(next_kid);
    }

    /// Makes the discovery document report `issuer` instead of the mock's
    /// real address — `jwks_uri` still points at the mock's real JWKS
    /// endpoint, so only the issuer-mismatch check is exercised, nothing
    /// downstream of it.
    pub fn misreport_discovery_issuer(&self, issuer: &str) {
        *self
            .discovery_issuer_override
            .write()
            .expect("the mock issuer's discovery-override lock was poisoned") =
            Some(issuer.to_string());
    }

    /// A signed access token for `sub`/`aud`, expiring `exp_offset_secs` from
    /// now (negative for an already-expired token).
    pub fn token(&self, sub: &str, aud: &str, exp_offset_secs: i64) -> String {
        let key = self
            .key
            .read()
            .expect("the mock issuer's key lock was poisoned");
        sign(&key, &self.base_url, sub, aud, exp_offset_secs)
    }

    /// Signs an arbitrary claims object with the current key — for tests
    /// that need to control a claim `token` doesn't expose (e.g. `nbf`).
    pub fn token_with_claims(&self, claims: &serde_json::Value) -> String {
        let key = self
            .key
            .read()
            .expect("the mock issuer's key lock was poisoned");
        let mut header = Header::new(Algorithm::ES384);
        header.kid = Some(key.kid.clone());

        let der = key
            .signing_key
            .to_pkcs8_der()
            .expect("encoding the mock signing key as PKCS#8 DER");
        let encoding_key = EncodingKey::from_ec_der(der.as_bytes());

        encode(&header, claims, &encoding_key).expect("signing the mock access token")
    }
}

fn generate_key(generation: usize) -> MockKey {
    let secret = SecretKey::generate();
    let signing_key = SigningKey::from(&secret);
    MockKey {
        kid: format!("mock-key-{generation}"),
        signing_key,
    }
}

#[derive(Serialize)]
struct Claims {
    sub: String,
    aud: String,
    iss: String,
    iat: i64,
    exp: i64,
}

fn sign(key: &MockKey, issuer: &str, sub: &str, aud: &str, exp_offset_secs: i64) -> String {
    let now = jsonwebtoken::get_current_timestamp() as i64;
    let claims = Claims {
        sub: sub.to_string(),
        aud: aud.to_string(),
        iss: issuer.to_string(),
        iat: now,
        exp: now + exp_offset_secs,
    };

    let mut header = Header::new(Algorithm::ES384);
    header.kid = Some(key.kid.clone());

    let der = key
        .signing_key
        .to_pkcs8_der()
        .expect("encoding the mock signing key as PKCS#8 DER");
    let encoding_key = EncodingKey::from_ec_der(der.as_bytes());

    encode(&header, &claims, &encoding_key).expect("signing the mock access token")
}

async fn discovery(State(state): State<MockState>) -> Json<serde_json::Value> {
    state.discovery_fetches.fetch_add(1, Ordering::SeqCst);
    let issuer = state
        .discovery_issuer_override
        .read()
        .expect("the mock issuer's discovery-override lock was poisoned")
        .clone()
        .unwrap_or_else(|| state.base_url.clone());

    Json(json!({
        "issuer": issuer,
        "jwks_uri": format!("{}/jwks", state.base_url),
    }))
}

async fn jwks(State(state): State<MockState>) -> Json<JwkSet> {
    state.jwks_fetches.fetch_add(1, Ordering::SeqCst);
    let key = state
        .key
        .read()
        .expect("the mock issuer's key lock was poisoned");
    let point = key.signing_key.verifying_key().to_sec1_point(false);
    let x = URL_SAFE_NO_PAD.encode(
        point
            .x()
            .expect("an uncompressed point has an x coordinate"),
    );
    let y = URL_SAFE_NO_PAD.encode(point.y().expect("an uncompressed point has a y coordinate"));

    Json(JwkSet {
        keys: vec![
            Jwk {
                common: CommonParameters {
                    public_key_use: Some(PublicKeyUse::Signature),
                    key_algorithm: Some(KeyAlgorithm::ES384),
                    key_id: Some(key.kid.clone()),
                    ..Default::default()
                },
                algorithm: AlgorithmParameters::EllipticCurve(EllipticCurveKeyParameters {
                    key_type: EllipticCurveKeyType::EC,
                    curve: EllipticCurve::P384,
                    x,
                    y,
                }),
            },
            decoy_encryption_key(),
        ],
    })
}

/// A JWK alongside the real one, marked `"use": "enc"` under a fixed,
/// well-known `kid` — see [`DECOY_ENCRYPTION_KID`].
fn decoy_encryption_key() -> Jwk {
    Jwk {
        common: CommonParameters {
            public_key_use: Some(PublicKeyUse::Encryption),
            key_algorithm: Some(KeyAlgorithm::ES384),
            key_id: Some(DECOY_ENCRYPTION_KID.to_string()),
            ..Default::default()
        },
        algorithm: AlgorithmParameters::EllipticCurve(EllipticCurveKeyParameters {
            key_type: EllipticCurveKeyType::EC,
            curve: EllipticCurve::P384,
            x: URL_SAFE_NO_PAD.encode([0u8; 48]),
            y: URL_SAFE_NO_PAD.encode([0u8; 48]),
        }),
    }
}
