//! The per-client rate limit, and whose address it counts against.
//!
//! By default the governor keys on the TCP peer, and a client's own
//! `X-Forwarded-For` changes nothing -- it could otherwise dodge the limit by
//! inventing a new address per request. With `trust_proxy_header` on (a
//! deployment behind a proxy that sets the header itself, like Railway's
//! edge), every client arrives from the proxy's one address, so the header
//! is the only way to tell them apart: exhausting one forwarded address must
//! leave another untouched.

mod common;

use common::{spawn_app, test_config, MockIssuer, AUDIENCE};
use reqwest::StatusCode;

/// Comfortably past the burst of 120: the bucket refills at 30/s, and a
/// local round trip is well under a millisecond, so this drains it.
const REQUESTS_TO_EXHAUST: usize = 200;

/// `/.well-known/jwks.json` is governed and needs no token or database row.
async fn get_as(
    client: &reqwest::Client,
    addr: std::net::SocketAddr,
    forwarded_for: &str,
) -> StatusCode {
    client
        .get(format!("http://{addr}/.well-known/jwks.json"))
        .header("x-forwarded-for", forwarded_for)
        .send()
        .await
        .expect("the test app responds")
        .status()
}

async fn exhaust(client: &reqwest::Client, addr: std::net::SocketAddr, forwarded_for: &str) {
    let mut limited = false;
    for _ in 0..REQUESTS_TO_EXHAUST {
        if get_as(client, addr, forwarded_for).await == StatusCode::TOO_MANY_REQUESTS {
            limited = true;
            break;
        }
    }
    assert!(
        limited,
        "{REQUESTS_TO_EXHAUST} requests never hit the rate limit"
    );
}

#[tokio::test]
async fn behind_a_trusted_proxy_each_forwarded_client_has_its_own_limit() {
    let mock = MockIssuer::start().await;
    let config = sync_api::Config {
        trust_proxy_header: true,
        ..test_config(mock.base_url(), AUDIENCE, None)
    };
    let (addr, _server) = spawn_app(config).await;
    let client = reqwest::Client::new();

    exhaust(&client, addr, "203.0.113.1").await;

    assert_eq!(get_as(&client, addr, "203.0.113.2").await, StatusCode::OK);
}

#[tokio::test]
async fn without_a_trusted_proxy_the_forwarded_header_is_ignored() {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    assert!(
        !config.trust_proxy_header,
        "the default must not trust the header"
    );
    let (addr, _server) = spawn_app(config).await;
    let client = reqwest::Client::new();

    exhaust(&client, addr, "203.0.113.1").await;

    // The other address shares the drained bucket, so a burst from it is
    // refused. Not just the next request: the bucket refills one slot every
    // ~33 ms, and a slow CI runner can take that long between two requests.
    // A burst of FOLLOW_UPS only all passes if each one waits a refill —
    // while a wrongly separate bucket of 120 would let every one through.
    const FOLLOW_UPS: usize = 10;
    let mut refused = 0;
    for _ in 0..FOLLOW_UPS {
        if get_as(&client, addr, "203.0.113.2").await == StatusCode::TOO_MANY_REQUESTS {
            refused += 1;
        }
    }
    assert!(
        refused > 0,
        "{FOLLOW_UPS} requests from another forwarded address all passed: the header was trusted"
    );
}
