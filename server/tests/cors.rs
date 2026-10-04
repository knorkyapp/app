//! CORS: a browser on the web app's origin may call the API; any other
//! origin gets no CORS headers, and with no origins configured the API sends
//! none at all — the desktop app is not a browser page and needs none.

mod common;

use common::{spawn_app, test_config, MockIssuer, AUDIENCE};
use reqwest::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_ORIGIN, ACCESS_CONTROL_REQUEST_HEADERS,
    ACCESS_CONTROL_REQUEST_METHOD, ORIGIN,
};
use reqwest::{Method, Response};

const WEB_APP: &str = "https://app.example.com";

async fn preflight(addr: std::net::SocketAddr, origin: &str) -> Response {
    reqwest::Client::new()
        .request(Method::OPTIONS, format!("http://{addr}/sync/upload"))
        .header(ORIGIN, origin)
        .header(ACCESS_CONTROL_REQUEST_METHOD, "POST")
        .header(
            ACCESS_CONTROL_REQUEST_HEADERS,
            "authorization, content-type, x-sync-protocol, x-sync-device, x-sync-client",
        )
        .send()
        .await
        .expect("the test app responds")
}

#[tokio::test]
async fn the_web_apps_preflight_for_an_upload_is_allowed() {
    let mock = MockIssuer::start().await;
    let config = sync_api::Config {
        cors_allowed_origins: vec![WEB_APP.to_string()],
        ..test_config(mock.base_url(), AUDIENCE, None)
    };
    let (addr, _server) = spawn_app(config).await;

    let response = preflight(addr, WEB_APP).await;

    assert!(response.status().is_success(), "{}", response.status());
    assert_eq!(
        response.headers().get(ACCESS_CONTROL_ALLOW_ORIGIN).unwrap(),
        WEB_APP
    );
    let allowed = response
        .headers()
        .get(ACCESS_CONTROL_ALLOW_HEADERS)
        .unwrap()
        .to_str()
        .unwrap()
        .to_lowercase();
    for header in [
        "authorization",
        "x-sync-protocol",
        "x-sync-device",
        "x-sync-client",
    ] {
        assert!(allowed.contains(header), "{header} not in {allowed}");
    }
}

#[tokio::test]
async fn another_origin_gets_no_cors_headers() {
    let mock = MockIssuer::start().await;
    let config = sync_api::Config {
        cors_allowed_origins: vec![WEB_APP.to_string()],
        ..test_config(mock.base_url(), AUDIENCE, None)
    };
    let (addr, _server) = spawn_app(config).await;

    let response = preflight(addr, "https://evil.example").await;

    assert!(response
        .headers()
        .get(ACCESS_CONTROL_ALLOW_ORIGIN)
        .is_none());
}

#[tokio::test]
async fn with_no_origins_configured_there_is_no_cors_at_all() {
    let mock = MockIssuer::start().await;
    let (addr, _server) = spawn_app(test_config(mock.base_url(), AUDIENCE, None)).await;

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/health"))
        .header(ORIGIN, WEB_APP)
        .send()
        .await
        .unwrap();

    assert!(response
        .headers()
        .get(ACCESS_CONTROL_ALLOW_ORIGIN)
        .is_none());
}
