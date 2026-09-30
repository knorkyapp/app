//! `Verifier`'s JWKS cache: an unknown `kid` costs at most one refetch per
//! cooldown (even under concurrent load, even when the fetch or the
//! discovery document itself is bad), and an unreachable issuer answers
//! `Upstream` rather than "unknown key id" for the rest of that cooldown --
//! an outage must not read to a client as a rejected sign-in. Everything
//! else about token verification lives in `tests/auth.rs`.

mod common;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use common::{token_with_kid, verifier_for, MockIssuer, AUDIENCE};
use sync_api::auth::oidc::{default_http_client, AuthError, Verifier};

#[tokio::test]
async fn a_discovery_issuer_mismatch_also_answers_upstream_for_the_rest_of_the_cooldown() {
    // The same outage-safety property as `a_failed_refresh_still_starts_the_cooldown`,
    // for a misconfiguration rather than a network failure. `refresh`'s
    // `last_error` bookkeeping covers any `Upstream` cause, so this pins that
    // the discovery-issuer mismatch goes through it too.
    let mock = MockIssuer::start().await;
    mock.misreport_discovery_issuer("http://someone-else.example/oidc");
    let verifier = verifier_for(&mock, None).with_refetch_cooldown(Duration::from_secs(60));
    let token = mock.token("user-1", AUDIENCE, 300);

    let first = verifier.verify(&token).await.unwrap_err();
    assert!(matches!(first, AuthError::Upstream(_)));
    assert_eq!(mock.discovery_fetch_count(), 1);

    let second = verifier.verify(&token).await.unwrap_err();
    assert!(
        matches!(second, AuthError::Upstream(_)),
        "within the cooldown after a discovery-issuer mismatch, this must still read as an outage, not a bad token; got {second:?}"
    );
    assert_eq!(
        mock.discovery_fetch_count(),
        1,
        "a failed discovery fetch must still start the cooldown -- no second attempt"
    );
}

#[tokio::test]
async fn an_unknown_kid_refetches_after_the_cooldown_elapses_but_not_again_right_after() {
    let mock = MockIssuer::start().await;
    // Long enough that ordinary async/network overhead between the second
    // and third `verify()` calls (a handful of ms) can't accidentally exceed
    // it and make the "not again right after" check flaky; still far faster
    // than the real 10s default.
    let cooldown = Duration::from_millis(300);
    let verifier = verifier_for(&mock, None).with_refetch_cooldown(cooldown);

    // Prime: a successful verify with the *original* key sets
    // `last_fetch = Some(_)`. Without this step every scenario below would
    // only ever hit the `None => true` branch of the cooldown check, which
    // can't be told apart from a buggy "refetch once, ever" — the mutation
    // this test exists to catch.
    let primed = verifier
        .verify(&mock.token("user-1", AUDIENCE, 300))
        .await
        .expect("priming succeeds");
    assert_eq!(primed, "user-1");
    assert_eq!(mock.jwks_fetch_count(), 1);

    mock.rotate();
    tokio::time::sleep(cooldown * 2).await;
    let after_cooldown = verifier
        .verify(&mock.token("user-1", AUDIENCE, 300))
        .await
        .expect("the cooldown elapsed since priming, so this refetches and succeeds");
    assert_eq!(after_cooldown, "user-1");
    assert_eq!(mock.jwks_fetch_count(), 2);

    mock.rotate();
    let err = verifier
        .verify(&mock.token("user-1", AUDIENCE, 300))
        .await
        .unwrap_err();
    assert!(matches!(err, AuthError::Invalid(_)));
    assert_eq!(
        mock.jwks_fetch_count(),
        2,
        "a rotation moments after the last refetch must not trigger another one"
    );
}

#[tokio::test]
async fn concurrent_unknown_kids_share_a_single_refetch() {
    let mock = MockIssuer::start().await;
    let verifier = Arc::new(verifier_for(&mock, None));
    mock.rotate();
    let token = mock.token("user-1", AUDIENCE, 300);

    let mut handles = Vec::new();
    for _ in 0..8 {
        let verifier = verifier.clone();
        let token = token.clone();
        handles.push(tokio::spawn(async move { verifier.verify(&token).await }));
    }
    for handle in handles {
        let sub = handle
            .await
            .expect("the task didn't panic")
            .expect("verification succeeds");
        assert_eq!(sub, "user-1");
    }

    assert_eq!(
        mock.jwks_fetch_count(),
        1,
        "concurrent unknown-kid lookups must share a single refetch"
    );
}

#[tokio::test]
async fn a_failed_refresh_still_starts_the_cooldown() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("binding the connection-refusing listener");
    let addr = listener.local_addr().expect("the listener's address");
    let attempts = Arc::new(AtomicUsize::new(0));
    let attempts_counter = attempts.clone();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            attempts_counter.fetch_add(1, Ordering::SeqCst);
            drop(stream); // accepted, then immediately closed
        }
    });

    let verifier = Verifier::new(
        "http://issuer.invalid/oidc".to_string(),
        AUDIENCE.to_string(),
        Some(format!("http://{addr}")),
        reqwest::Client::new(),
    )
    .with_refetch_cooldown(Duration::from_secs(60));
    let token = token_with_kid("whatever");

    let first = verifier.verify(&token).await.unwrap_err();
    assert!(matches!(first, AuthError::Upstream(_)));
    assert_eq!(attempts.load(Ordering::SeqCst), 1);

    // Within the cooldown, a second request must not retry the fetch -- but
    // it also must not read as "unknown key id" (401): that's the
    // mass-logout behavior an outage must not trigger. It gets the same
    // Upstream (503) the first request did, reusing that attempt's reason.
    let second = verifier.verify(&token).await.unwrap_err();
    assert!(
        matches!(second, AuthError::Upstream(_)),
        "within the cooldown after a failed attempt, this must still read as an outage, not a bad token; got {second:?}"
    );
    assert_eq!(
        attempts.load(Ordering::SeqCst),
        1,
        "a failed refresh must still start the cooldown -- no second attempt"
    );
}

#[tokio::test]
async fn an_unresponsive_issuer_fails_within_the_configured_timeout() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("binding the black-hole listener");
    let addr = listener
        .local_addr()
        .expect("the black-hole listener's address");
    let _black_hole = tokio::spawn(async move {
        let mut kept = Vec::new();
        // Accept and hold each connection open, but never respond --
        // simulates an issuer that's up but hung.
        while let Ok((stream, _)) = listener.accept().await {
            kept.push(stream);
        }
    });

    let verifier = Verifier::new(
        "http://issuer.invalid/oidc".to_string(),
        AUDIENCE.to_string(),
        Some(format!("http://{addr}")),
        default_http_client(),
    );
    let token = token_with_kid("whatever");

    let outcome = tokio::time::timeout(Duration::from_secs(8), verifier.verify(&token)).await;

    let result =
        outcome.expect("verify() must return within 8s -- well past the client's 5s total timeout, never hang forever");
    let err = result.expect_err("an unresponsive issuer must not verify");
    assert!(matches!(err, AuthError::Upstream(_)));
}

#[tokio::test]
async fn a_non_routable_issuer_fails_within_the_connect_timeout() {
    // 10.255.255.1: inside the private 10.0.0.0/8 block, not locally
    // assigned here, and (unlike a closed local port) not something that
    // answers "connection refused" immediately -- a real network stack
    // either times out waiting to connect or gets an unreachable error, both
    // exercising the *connect* timeout specifically, distinct from the
    // *total* timeout the black-hole test above exercises. Uses its own
    // short injected connect timeout rather than the real 3s one, so this
    // stays fast.
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(300))
        .build()
        .expect("building a client with a short connect timeout");
    let verifier = Verifier::new(
        "http://issuer.invalid/oidc".to_string(),
        AUDIENCE.to_string(),
        Some("http://10.255.255.1:1".to_string()),
        client,
    );
    let token = token_with_kid("whatever");

    let outcome = tokio::time::timeout(Duration::from_secs(5), verifier.verify(&token)).await;

    let result =
        outcome.expect("verify() must return within 5s -- well past the 300ms connect timeout");
    let err = result.expect_err("a non-routable issuer must not verify");
    assert!(matches!(err, AuthError::Upstream(_)));
}
