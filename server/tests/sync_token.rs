//! `GET /sync/token` and `GET /.well-known/jwks.json`: the JWKS endpoint
//! needs no auth and publishes exactly one P-256 signing key, and a minted
//! token verifies end-to-end against that published key set -- ES256,
//! the caller's `sub`, the configured `aud`, `exp - iat == TOKEN_TTL_SECS`,
//! and a response `expiresAt` matching the token's own `exp` -- the same way
//! PowerSync's `service.yaml` (`client_auth.jwks_uri`) would.

mod common;

use common::{spawn_app, test_config, MockIssuer, AUDIENCE};
use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use sync_api::token::TOKEN_TTL_SECS;

/// A claims shape wide enough to check every property these tests care
/// about: `sub`, `aud` and the `iat`/`exp` gap.
#[derive(Deserialize)]
struct PowerSyncClaims {
    sub: String,
    aud: String,
    iat: u64,
    exp: u64,
}

#[tokio::test]
async fn jwks_endpoint_requires_no_auth_and_publishes_a_p256_signing_key() {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    let (addr, _server) = spawn_app(config).await;

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/.well-known/jwks.json"))
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), reqwest::StatusCode::OK);
    let jwks: JwkSet = response.json().await.expect("the body is a JwkSet");
    assert_eq!(jwks.keys.len(), 1);
}

#[tokio::test]
async fn sync_token_mints_a_token_that_verifies_against_the_published_jwks_and_returns_the_configured_endpoint(
) {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    let expected_endpoint = config.powersync_public_url.clone();
    let expected_audience = config.powersync_audience.clone();
    let (addr, _server) = spawn_app(config).await;
    let caller_token = mock.token("user-1", AUDIENCE, 300);

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/sync/token"))
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {caller_token}"),
        )
        .send()
        .await
        .expect("the test app responds");
    assert_eq!(response.status(), reqwest::StatusCode::OK);

    let body: serde_json::Value = response.json().await.expect("the body is JSON");
    assert_eq!(body["endpoint"], expected_endpoint);
    let minted = body["token"].as_str().expect("token is a string");
    let header = jsonwebtoken::decode_header(minted).expect("the minted token has a valid header");
    assert_eq!(header.alg, Algorithm::ES256);
    let kid = header.kid.expect("the header carries a kid");

    // Verify end-to-end through the real, unauthenticated JWKS endpoint --
    // exactly what PowerSync's `service.yaml` (`client_auth.jwks_uri`) does.
    let jwks: JwkSet = reqwest::Client::new()
        .get(format!("http://{addr}/.well-known/jwks.json"))
        .send()
        .await
        .expect("fetching the published jwks")
        .json()
        .await
        .expect("the jwks body parses");
    let jwk = jwks
        .find(&kid)
        .expect("the minted token's kid is published");
    let decoding_key = DecodingKey::from_jwk(jwk).expect("a P-256 sig JWK decodes");

    let mut validation = Validation::new(Algorithm::ES256);
    validation.set_audience(&[expected_audience.as_str()]);
    validation.set_required_spec_claims(&["exp", "aud", "sub"]);
    let data = jsonwebtoken::decode::<PowerSyncClaims>(minted, &decoding_key, &validation)
        .expect("the minted token verifies against the published jwks");

    assert_eq!(data.claims.sub, "user-1");
    assert_eq!(data.claims.aud, expected_audience);
    assert_eq!(data.claims.exp - data.claims.iat, TOKEN_TTL_SECS);
    assert_eq!(
        body["expiresAt"].as_u64(),
        Some(data.claims.exp),
        "the response's expiresAt must match the token's own exp"
    );
}
