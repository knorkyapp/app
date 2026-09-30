//! The one-shot loopback listener that catches the authorization redirect.
//!
//! RFC 8252 §7.3: a native app redirects to `http://127.0.0.1:{port}` and the
//! authorization server must ignore the port. Verified against Logto 1.43.0 on
//! 2026-09-27 — `:0` and `:54321` were both accepted against a registration of
//! `:3737`, while `localhost` and a different path were rejected. So we bind
//! port 0, let the operating system pick, and never need a fixed port.
//!
//! **Register the IP literal, not `localhost`.** It gets no port exemption.

use std::io::{BufRead as _, BufReader, Write as _};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::time::{Duration, Instant};

use super::AuthError;

/// The path the authorization server redirects to. Matched exactly by Logto,
/// so it must be identical to what is registered in the console.
pub const CALLBACK_PATH: &str = "/callback";

/// What came back on the redirect.
#[derive(Debug, PartialEq, Eq)]
pub struct Callback {
    pub code: String,
    pub state: String,
}

pub struct Listener {
    inner: TcpListener,
    redirect_uri: String,
}

impl Listener {
    /// Binds `127.0.0.1:0` — any free port, chosen by the operating system.
    pub fn bind() -> Result<Self, AuthError> {
        let inner = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .map_err(|e| AuthError::Loopback(format!("could not bind a loopback port: {e}")))?;
        let port = inner
            .local_addr()
            .map_err(|e| AuthError::Loopback(e.to_string()))?
            .port();
        Ok(Self {
            inner,
            redirect_uri: format!("http://127.0.0.1:{port}{CALLBACK_PATH}"),
        })
    }

    /// The exact `redirect_uri` to send to the authorization endpoint.
    pub fn redirect_uri(&self) -> &str {
        &self.redirect_uri
    }

    /// Waits for the browser to arrive, then stops listening.
    ///
    /// `expected_state` is checked here rather than by the caller so that a
    /// mismatched request is answered and discarded without ending the wait —
    /// otherwise anything that probes the port could cancel a sign-in.
    pub fn wait_for_callback(
        self,
        expected_state: &str,
        timeout: Duration,
    ) -> Result<Callback, AuthError> {
        let deadline = Instant::now() + timeout;
        self.inner
            .set_nonblocking(false)
            .map_err(|e| AuthError::Loopback(e.to_string()))?;

        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(AuthError::TimedOut);
            }

            let (stream, _) = self
                .inner
                .accept()
                .map_err(|e| AuthError::Loopback(format!("accept failed: {e}")))?;
            let _ = stream.set_read_timeout(Some(remaining));

            match Self::serve_one(stream, expected_state) {
                // A request that is not our callback — a favicon fetch, a port
                // scan, a stale tab. Answered, ignored, keep waiting.
                Ok(None) => continue,
                Ok(Some(callback)) => return Ok(callback),
                Err(e) => return Err(e),
            }
        }
    }

    /// Reads one request line, answers it, and reports whether it was the
    /// callback we are waiting for.
    fn serve_one(
        mut stream: TcpStream,
        expected_state: &str,
    ) -> Result<Option<Callback>, AuthError> {
        let mut line = String::new();
        let read = BufReader::new(
            stream
                .try_clone()
                .map_err(|e| AuthError::Loopback(e.to_string()))?,
        )
        .read_line(&mut line);
        if read.is_err() || line.is_empty() {
            let _ = respond(&mut stream, 400, "Bad request.");
            return Ok(None);
        }

        let Some(target) = request_target(&line) else {
            let _ = respond(&mut stream, 400, "Bad request.");
            return Ok(None);
        };

        let (path, query) = split_target(target);
        if path != CALLBACK_PATH {
            let _ = respond(&mut stream, 404, "Not found.");
            return Ok(None);
        }

        match parse_callback(query, expected_state) {
            Ok(callback) => {
                let _ = respond(
                    &mut stream,
                    200,
                    concat!(
                        "Signed in. You can close this tab and return to ",
                        crate::identity::app_name!(),
                        "."
                    ),
                );
                Ok(Some(callback))
            }
            // A state mismatch is not necessarily an attack — it is also what a
            // reloaded old tab looks like. Either way it is not our callback,
            // so keep waiting rather than failing the sign-in.
            Err(AuthError::StateMismatch) => {
                let _ = respond(&mut stream, 400, "This sign-in link is no longer valid.");
                Ok(None)
            }
            Err(e) => {
                let _ = respond(
                    &mut stream,
                    400,
                    concat!(
                        "Sign-in failed. Return to ",
                        crate::identity::app_name!(),
                        "."
                    ),
                );
                Err(e)
            }
        }
    }
}

/// `GET /callback?code=… HTTP/1.1` -> `/callback?code=…`
fn request_target(request_line: &str) -> Option<&str> {
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?;
    let target = parts.next()?;
    (method == "GET").then_some(target)
}

fn split_target(target: &str) -> (&str, &str) {
    match target.split_once('?') {
        Some((path, query)) => (path, query),
        None => (target, ""),
    }
}

/// Reads `code` and `state` out of the query, or turns the server's `error`
/// into ours.
fn parse_callback(query: &str, expected_state: &str) -> Result<Callback, AuthError> {
    let mut code = None;
    let mut state = None;
    let mut error = None;
    let mut error_description = None;

    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, raw) = pair.split_once('=').unwrap_or((pair, ""));
        let value = percent_decode(raw);
        match key {
            "code" => code = Some(value),
            "state" => state = Some(value),
            "error" => error = Some(value),
            "error_description" => error_description = Some(value),
            _ => {}
        }
    }

    if let Some(error) = error {
        return Err(AuthError::Provider(match error_description {
            Some(d) => format!("{error}: {d}"),
            None => error,
        }));
    }

    // Checked before the code is used for anything.
    //
    // An empty `expected_state` is rejected rather than compared: we always
    // generate 43 characters of randomness, so an empty one means a bug
    // upstream — and comparing it would quietly turn the whole check into a
    // no-op that any caller could satisfy by sending `state=`.
    if expected_state.is_empty() {
        return Err(AuthError::StateMismatch);
    }
    match state.as_deref() {
        Some(s) if s == expected_state => {}
        _ => return Err(AuthError::StateMismatch),
    }

    code.filter(|c| !c.is_empty())
        .map(|code| Callback {
            code,
            state: expected_state.to_string(),
        })
        .ok_or_else(|| AuthError::Provider("the redirect carried no authorization code".into()))
}

/// `+` and `%XX`, which is all an OIDC redirect query ever contains.
fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
                match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(byte) => {
                        out.push(byte);
                        i += 3;
                    }
                    None => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn respond(stream: &mut TcpStream, status: u16, message: &str) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        _ => "Bad Request",
    };
    let body = format!(
        "<!doctype html><meta charset=\"utf-8\"><title>{app}</title>\
         <body style=\"font:16px system-ui;margin:4rem auto;max-width:28rem\">{message}</body>",
        app = crate::identity::APP_NAME,
    );
    write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    )?;
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read as _;

    #[test]
    fn binds_a_loopback_port_and_reports_it() {
        let listener = Listener::bind().unwrap();
        let uri = listener.redirect_uri().to_string();
        assert!(
            uri.starts_with("http://127.0.0.1:"),
            "must be the IP literal, not localhost: {uri}"
        );
        assert!(uri.ends_with(CALLBACK_PATH), "{uri}");
        let port: u16 = uri
            .trim_start_matches("http://127.0.0.1:")
            .trim_end_matches(CALLBACK_PATH)
            .parse()
            .unwrap();
        assert_ne!(port, 0, "the OS should have chosen a real port");
    }

    /// Two listeners at once must not collide. Binding port 0 is the whole
    /// reason a second sign-in attempt does not fail with "address in use".
    #[test]
    fn two_listeners_get_different_ports() {
        let a = Listener::bind().unwrap();
        let b = Listener::bind().unwrap();
        assert_ne!(a.redirect_uri(), b.redirect_uri());
    }

    #[test]
    fn reads_the_code_and_state_from_the_query() {
        let got = parse_callback("code=abc123&state=xyz", "xyz").unwrap();
        assert_eq!(
            got,
            Callback {
                code: "abc123".into(),
                state: "xyz".into()
            }
        );
    }

    #[test]
    fn percent_escapes_in_the_code_are_decoded() {
        let got = parse_callback("code=a%2Fb%2Bc&state=s", "s").unwrap();
        assert_eq!(got.code, "a/b+c");
    }

    /// Without this check, anything that can reach the loopback port can feed
    /// the app an authorization code of its choosing.
    #[test]
    fn a_wrong_state_is_rejected() {
        assert!(matches!(
            parse_callback("code=abc&state=not-ours", "ours"),
            Err(AuthError::StateMismatch)
        ));
    }

    /// And a missing state must not compare equal to anything.
    #[test]
    fn a_missing_state_is_rejected() {
        assert!(matches!(
            parse_callback("code=abc", "ours"),
            Err(AuthError::StateMismatch)
        ));
    }

    /// The check must not be satisfiable by sending nothing. If an upstream
    /// bug ever produced an empty state, comparing it would turn the whole
    /// defence into a no-op that any caller could pass.
    #[test]
    fn an_empty_expected_state_never_matches() {
        assert!(matches!(
            parse_callback("code=abc&state=", ""),
            Err(AuthError::StateMismatch)
        ));
        assert!(matches!(
            parse_callback("code=abc", ""),
            Err(AuthError::StateMismatch)
        ));
    }

    #[test]
    fn an_error_redirect_becomes_a_provider_error_with_its_description() {
        let err = parse_callback(
            "error=access_denied&error_description=User%20cancelled&state=s",
            "s",
        )
        .unwrap_err();
        match err {
            AuthError::Provider(m) => {
                assert!(m.contains("access_denied"), "{m}");
                assert!(m.contains("User cancelled"), "{m}");
            }
            other => panic!("expected a provider error, got {other:?}"),
        }
    }

    /// An error is reported even when the state matches nothing, because the
    /// server does not always echo state on an error.
    #[test]
    fn an_error_redirect_is_reported_before_the_state_check() {
        assert!(matches!(
            parse_callback("error=server_error", "ours"),
            Err(AuthError::Provider(_))
        ));
    }

    #[test]
    fn a_redirect_with_no_code_is_an_error_not_an_empty_success() {
        assert!(parse_callback("state=s", "s").is_err());
        assert!(parse_callback("code=&state=s", "s").is_err());
    }

    #[test]
    fn parses_the_request_line() {
        assert_eq!(
            request_target("GET /callback?code=1 HTTP/1.1"),
            Some("/callback?code=1")
        );
        assert_eq!(request_target("POST /callback HTTP/1.1"), None);
        assert_eq!(request_target("garbage"), None);
    }

    #[test]
    fn splits_a_target_with_and_without_a_query() {
        assert_eq!(split_target("/callback?a=1"), ("/callback", "a=1"));
        assert_eq!(split_target("/callback"), ("/callback", ""));
    }

    /// End to end over a real socket: the browser's GET arrives, the listener
    /// answers it, and the caller gets the code.
    #[test]
    fn a_real_request_on_the_socket_delivers_the_code() {
        let listener = Listener::bind().unwrap();
        let uri = listener.redirect_uri().to_string();
        let addr = uri
            .trim_start_matches("http://")
            .trim_end_matches(CALLBACK_PATH)
            .to_string();

        let browser = std::thread::spawn(move || {
            let mut s = TcpStream::connect(addr).unwrap();
            write!(
                s,
                "GET /callback?code=real-code&state=st HTTP/1.1\r\nHost: x\r\n\r\n"
            )
            .unwrap();
            let mut body = String::new();
            let _ = s.read_to_string(&mut body);
            body
        });

        let got = listener
            .wait_for_callback("st", Duration::from_secs(5))
            .unwrap();
        assert_eq!(got.code, "real-code");

        let response = browser.join().unwrap();
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("close this tab"), "{response}");
    }

    /// A stray request must not end the wait — otherwise a browser's
    /// speculative favicon fetch cancels the sign-in.
    #[test]
    fn an_unrelated_request_does_not_end_the_wait() {
        let listener = Listener::bind().unwrap();
        let uri = listener.redirect_uri().to_string();
        let addr = uri
            .trim_start_matches("http://")
            .trim_end_matches(CALLBACK_PATH)
            .to_string();

        std::thread::spawn(move || {
            for request in [
                "GET /favicon.ico HTTP/1.1\r\nHost: x\r\n\r\n",
                "GET /callback?code=c&state=stale HTTP/1.1\r\nHost: x\r\n\r\n",
                "GET /callback?code=wanted&state=st HTTP/1.1\r\nHost: x\r\n\r\n",
            ] {
                let mut s = TcpStream::connect(&addr).unwrap();
                write!(s, "{request}").unwrap();
                let mut sink = String::new();
                let _ = s.read_to_string(&mut sink);
            }
        });

        let got = listener
            .wait_for_callback("st", Duration::from_secs(5))
            .unwrap();
        assert_eq!(got.code, "wanted");
    }
}
