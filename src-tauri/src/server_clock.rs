//! One reading of the data server's clock, for the frontend's clock offset
//! (`src/sync/serverClock.ts`).
//!
//! The web app reads `GET /health` itself. The desktop asks here instead, so
//! the request leaves from Rust and CORS never applies, and so the send and
//! receive times are taken right around the request, not across the IPC hop.
//! `/health` needs no sign-in: the clock works as soon as a data server is
//! configured.

use std::time::Duration;

use reqwest::Url;
use serde::Serialize;
use serde_json::Value;

type R<T> = Result<T, String>;

/// A clock reading is useless once it took this long, so do not wait longer.
const TIMEOUT: Duration = Duration::from_secs(10);

/// The three times the offset is computed from, all Unix milliseconds:
/// `sentAt` and `receivedAt` on this device's clock, `serverTime` on the
/// server's.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClockSample {
    pub sent_at: i64,
    pub server_time: i64,
    pub received_at: i64,
}

/// Reads the data server's clock at `api_url` (the same address sync uses).
#[tauri::command]
pub async fn server_clock_sample(api_url: String) -> R<ClockSample> {
    sample(&api_url).await
}

async fn sample(api_url: &str) -> R<ClockSample> {
    let url = health_url(api_url)?;
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .build()
        .map_err(|e| format!("could not build the HTTP client: {e}"))?;
    let sent_at = chrono::Utc::now().timestamp_millis();
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("the data server did not answer: {e}"))?;
    // `/health` answers 503 when its database is down; its clock is still right.
    let body = response
        .text()
        .await
        .map_err(|e| format!("the data server's answer broke off: {e}"))?;
    let received_at = chrono::Utc::now().timestamp_millis();
    Ok(ClockSample {
        sent_at,
        server_time: server_time(&body)?,
        received_at,
    })
}

/// `<api_url>/health`. Only http and https addresses are accepted.
fn health_url(api_url: &str) -> R<Url> {
    let base = Url::parse(api_url.trim()).map_err(|e| format!("not a data server address: {e}"))?;
    if !matches!(base.scheme(), "http" | "https") {
        return Err(format!("not an http(s) address: {api_url}"));
    }
    let path = format!("{}/health", base.path().trim_end_matches('/'));
    let mut url = base;
    url.set_path(&path);
    url.set_query(None);
    Ok(url)
}

/// `serverTime` from a `/health` body.
fn server_time(body: &str) -> R<i64> {
    let parsed: Value = serde_json::from_str(body)
        .map_err(|_| "the data server's answer is not JSON".to_string())?;
    parsed["serverTime"]
        .as_i64()
        .filter(|t| *t > 0)
        .ok_or_else(|| "the data server does not report its time; it may need an update".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn the_health_url_sits_under_the_api_address() {
        let cases = [
            ("https://api.example.com", "https://api.example.com/health"),
            ("https://api.example.com/", "https://api.example.com/health"),
            (
                "http://127.0.0.1:8080/api/",
                "http://127.0.0.1:8080/api/health",
            ),
            (" https://a.example/x?y=1 ", "https://a.example/x/health"),
        ];
        for (input, expected) in cases {
            assert_eq!(health_url(input).unwrap().as_str(), expected, "{input}");
        }
    }

    #[test]
    fn only_http_addresses_are_read() {
        for bad in ["", "not a url", "file:///etc/passwd", "ftp://example.com"] {
            assert!(health_url(bad).is_err(), "{bad} must be refused");
        }
    }

    #[test]
    fn the_server_time_is_read_from_the_body() {
        assert_eq!(
            server_time(r#"{"status":"ok","serverTime":1760000000000}"#),
            Ok(1_760_000_000_000)
        );
        assert!(server_time(r#"{"status":"ok"}"#).is_err(), "an old server");
        assert!(server_time(r#"{"serverTime":"soon"}"#).is_err());
        assert!(server_time(r#"{"serverTime":0}"#).is_err());
        assert!(server_time("<html>").is_err());
    }

    /// Answers one request with `status` and `body`, then closes.
    async fn serve_once(status: &str, body: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let head = format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 1024];
            let _ = socket.read(&mut request).await;
            socket.write_all(head.as_bytes()).await.unwrap();
            socket.write_all(body.as_bytes()).await.unwrap();
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn a_sample_brackets_the_server_time_with_the_local_times() {
        let api = serve_once("200 OK", r#"{"status":"ok","serverTime":1000}"#).await;
        let s = sample(&api).await.unwrap();
        assert_eq!(s.server_time, 1000);
        assert!(s.sent_at <= s.received_at);
    }

    #[tokio::test]
    async fn a_server_whose_database_is_down_still_gives_its_time() {
        let api = serve_once(
            "503 Service Unavailable",
            r#"{"status":"unavailable","serverTime":42}"#,
        )
        .await;
        assert_eq!(sample(&api).await.unwrap().server_time, 42);
    }

    #[tokio::test]
    async fn an_unreachable_server_is_an_error() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        assert!(sample(&format!("http://127.0.0.1:{port}")).await.is_err());
    }
}
