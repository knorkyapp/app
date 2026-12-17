//! Verifying Logto access tokens: the algorithm always comes from the
//! matched JWK, `iss` is compared verbatim against the configured issuer,
//! and forged/malformed tokens (wrong audience, wrong issuer, expired,
//! not-yet-valid, `alg: none`, an algorithm-confusion attack, an unknown or
//! non-signature `kid`) are all rejected. Refetch/cooldown/outage behavior
//! lives in `tests/auth_cache.rs`; the routes `AuthUser` guards have their
//! own files (`tests/status.rs`, `tests/sync_token.rs`).

mod common;

use common::{b64_json, token_with_kid, verifier_for, MockIssuer, AUDIENCE};
use sync_api::auth::oidc::{AuthError, Verifier};

#[tokio::test]
async fn a_valid_token_verifies_to_its_sub() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let token = mock.token("user-1", AUDIENCE, 300);

    let sub = verifier
        .verify(&token)
        .await
        .expect("a well-formed token from the trusted issuer verifies");

    assert_eq!(sub, "user-1");
}

#[tokio::test]
async fn wrong_audience_is_rejected() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let token = mock.token("user-1", "https://someone-else.test", 300);

    let err = verifier.verify(&token).await.unwrap_err();

    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn wrong_issuer_is_rejected() {
    let mock = MockIssuer::start().await;
    // The verifier's configured issuer matches the mock's real address, so
    // discovery succeeds cleanly (see the discovery-issuer-mismatch test in
    // `tests/auth_cache.rs` for the *other* kind of issuer problem) — this
    // token's own `iss` claim is simply forged to a different value.
    let verifier = verifier_for(&mock, None);
    let claims = serde_json::json!({
        "sub": "user-1",
        "aud": AUDIENCE,
        "iss": "http://someone-else.example/oidc",
        "exp": jsonwebtoken::get_current_timestamp() + 300,
    });
    let token = mock.token_with_claims(&claims);

    let err = verifier.verify(&token).await.unwrap_err();

    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn an_expired_token_is_rejected() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    // Comfortably beyond the 60s leeway -- expired-by-240s, not just
    // expired-by-an-instant that leeway would forgive.
    let token = mock.token("user-1", AUDIENCE, -300);

    let err = verifier.verify(&token).await.unwrap_err();

    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn a_not_yet_valid_token_is_rejected() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let now = jsonwebtoken::get_current_timestamp() as i64;
    let claims = serde_json::json!({
        "sub": "user-1",
        "aud": AUDIENCE,
        "iss": mock.base_url(),
        "iat": now,
        "nbf": now + 3600, // an hour from now -- well beyond the 60s leeway
        "exp": now + 7200,
    });
    let token = mock.token_with_claims(&claims);

    let err = verifier.verify(&token).await.unwrap_err();

    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn an_alg_none_token_is_rejected() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let token = format!(
        "{}.{}.",
        b64_json(r#"{"alg":"none","typ":"JWT"}"#),
        b64_json(
            r#"{"sub":"user-1","aud":"https://api.example.test","iss":"unused","exp":9999999999}"#
        ),
    );

    let err = verifier.verify(&token).await.unwrap_err();

    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn a_header_alg_that_disagrees_with_the_matched_jwk_is_rejected() {
    // The real key is P-384/ES384; a header claiming ES256 must not verify
    // even under the real `kid` -- the algorithm used comes from the JWK,
    // never the header, so this is rejected before any signature is even
    // attempted (the trailing segment here isn't a real signature).
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let kid = mock.current_kid();
    let header = format!(r#"{{"alg":"ES256","kid":"{kid}"}}"#);
    let claims = format!(
        r#"{{"sub":"user-1","aud":"{AUDIENCE}","iss":"{}","exp":9999999999}}"#,
        mock.base_url()
    );
    let token = format!(
        "{}.{}.unchecked-signature",
        b64_json(&header),
        b64_json(&claims)
    );

    let err = verifier.verify(&token).await.unwrap_err();

    // The specific *reason* matters here, not just that it failed: this must
    // be jsonwebtoken's own `InvalidAlgorithm` -- the check that happens
    // before any signature is even looked at (see `decode()`'s source) --
    // rather than, say, a signature-verification failure that would also
    // occur if the code trusted the header's `alg` and simply failed to find
    // a matching key of that shape. If it trusted the header, this
    // assertion is exactly what would catch it.
    match err {
        AuthError::Invalid(reason) => assert!(
            reason.contains("InvalidAlgorithm"),
            "expected jsonwebtoken's InvalidAlgorithm (proving the algorithm came from the JWK, not the header), got: {reason}"
        ),
        other => panic!("expected AuthError::Invalid, got {other:?}"),
    }
}

#[tokio::test]
async fn a_hs256_confusion_attack_under_the_real_kid_is_rejected() {
    // The classic RS/ES-to-HS256 key-confusion attack: sign with `alg:
    // HS256`, keyed with the *public* EC key's own bytes (public, so an
    // attacker has them from the JWKS too) under the real `kid`. This is
    // rejected in depth: jsonwebtoken's own HMAC path refuses a non-HMAC
    // `DecodingKey`, and separately `algorithm_for_jwk`'s unit tests (in
    // `src/auth/oidc.rs`) pin that the algorithm used for verification is
    // read from the matched JWK, never trusted from this header.
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    verifier
        .verify(&mock.token("user-1", AUDIENCE, 300))
        .await
        .expect("priming the verifier's key cache with the real key");
    let kid = mock.current_kid();
    let public_key_bytes = mock.current_public_key_sec1();

    let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::HS256);
    header.kid = Some(kid);
    let claims = serde_json::json!({
        "sub": "user-1",
        "aud": AUDIENCE,
        "iss": mock.base_url(),
        "exp": jsonwebtoken::get_current_timestamp() + 300,
    });
    let token = jsonwebtoken::encode(
        &header,
        &claims,
        &jsonwebtoken::EncodingKey::from_secret(&public_key_bytes)
            .expect("a key that is not empty"),
    )
    .expect("encoding the forged token");

    let err = verifier.verify(&token).await.unwrap_err();

    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn an_unknown_kid_error_message_uses_debug_formatting_for_the_kid() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let token = token_with_kid("totally-unknown-kid");

    let err = verifier.verify(&token).await.unwrap_err();

    match err {
        AuthError::Invalid(message) => {
            assert!(
                message.contains("\"totally-unknown-kid\""),
                "expected the kid Debug-quoted in the message, got: {message}"
            );
        }
        other => panic!("expected AuthError::Invalid, got {other:?}"),
    }
}

#[tokio::test]
async fn a_non_signature_jwk_is_never_matched_even_if_its_kid_is_requested() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let token = token_with_kid(mock.decoy_encryption_kid());

    let err = verifier.verify(&token).await.unwrap_err();

    // A forged trailing "signature" would fail either way (whether or not
    // the decoy key gets used), so the discriminating check is the *reason*:
    // the decoy must be treated as an unmatched kid, never as a key that
    // verification was even attempted against.
    match err {
        AuthError::Invalid(message) => assert!(
            message.contains("unknown key id"),
            "expected the decoy encryption key to be treated as an unmatched kid, not used for verification; got: {message}"
        ),
        other => panic!("expected AuthError::Invalid, got {other:?}"),
    }
}

#[tokio::test]
async fn a_discovery_document_reporting_a_different_issuer_is_rejected() {
    let mock = MockIssuer::start().await;
    mock.misreport_discovery_issuer("http://someone-else.example/oidc");
    let verifier = verifier_for(&mock, None); // the *configured* issuer is the correct one
    let token = mock.token("user-1", AUDIENCE, 300);

    let err = verifier.verify(&token).await.unwrap_err();

    // An outage/misconfiguration, not a bad token: this must not read to a
    // client as "your sign-in is invalid".
    assert!(matches!(err, AuthError::Upstream(_)));
}

#[tokio::test]
async fn a_trailing_slash_on_the_issuer_does_not_break_the_discovery_url() {
    let mock = MockIssuer::start().await;
    let verifier = Verifier::new(
        format!("{}/", mock.base_url()),
        AUDIENCE.to_string(),
        None,
        reqwest::Client::new(),
    );
    let token = mock.token("user-1", AUDIENCE, 300);

    let err = verifier.verify(&token).await.unwrap_err();

    // Discovery/JWKS must still be reachable -- a broken double-slash URL
    // would 404 and surface as Upstream. The eventual failure here is the
    // deliberate, verbatim `iss` mismatch (the token's real `iss` has no
    // trailing slash, but the configured issuer -- compared verbatim -- does).
    assert!(matches!(err, AuthError::Invalid(_)));
}

#[tokio::test]
async fn oidc_fetch_base_rewrites_the_fetch_url_but_iss_still_compares_to_the_configured_issuer() {
    let mock = MockIssuer::start().await;
    // The configured issuer matches the mock's own address (so `iss`
    // validates), but every fetch is routed through `fetch_base` — proving
    // that rewrite doesn't also change what `iss` is checked against.
    let verifier = verifier_for(&mock, Some(mock.origin()));
    let token = mock.token("user-1", AUDIENCE, 300);

    let sub = verifier
        .verify(&token)
        .await
        .expect("fetch_base only changes where the keys are fetched from");

    assert_eq!(sub, "user-1");
}

/// A valid token for `user-1` whose `scope` claim is `scope`.
fn token_with_scope(mock: &MockIssuer, scope: serde_json::Value) -> String {
    mock.token_with_claims(&serde_json::json!({
        "sub": "user-1",
        "aud": AUDIENCE,
        "iss": mock.base_url(),
        "exp": jsonwebtoken::get_current_timestamp() + 300,
        "scope": scope,
    }))
}

#[tokio::test]
async fn a_scope_claim_that_is_not_a_string_still_verifies() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);

    for scope in [serde_json::json!(["a", "b"]), serde_json::json!(5)] {
        let sub = verifier
            .verify(&token_with_scope(&mock, scope.clone()))
            .await
            .unwrap_or_else(|err| panic!("scope {scope} was refused: {err:?}"));
        assert_eq!(sub, "user-1");
    }
}

#[tokio::test]
async fn the_scope_claim_may_be_a_string_or_a_list() {
    let mock = MockIssuer::start().await;
    let verifier = verifier_for(&mock, None);
    let cases = [
        (serde_json::json!("a  b"), vec!["a", "b"]),
        (serde_json::json!(["a", "b"]), vec!["a", "b"]),
        (serde_json::json!(["a", 5]), vec!["a"]),
        (serde_json::json!(5), vec![]),
        (serde_json::json!(null), vec![]),
    ];

    for (scope, expected) in cases {
        let verified = verifier
            .verify_token(&token_with_scope(&mock, scope.clone()))
            .await
            .unwrap_or_else(|err| panic!("scope {scope} was refused: {err:?}"));
        assert_eq!(verified.scopes, expected, "scope {scope}");
    }
}
