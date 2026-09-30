//! Test doubles for the sync connector: a scripted knorky API on a real
//! loopback socket, and an access-token source that never touches the
//! network.
//!
//! The mock API is hand-rolled over `std::net`, the same call
//! `auth::access`'s mock Logto makes: nothing in this crate's dependency
//! tree is an HTTP server, and a scripted list of answers does not need one.

use std::io::{BufRead as _, BufReader, Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::auth::access::{AccessTokenSource, BoxFuture};
use crate::auth::AuthError;

/// One request the mock received.
#[derive(Debug, Clone)]
pub struct Recorded {
    pub method: String,
    /// Path and query, as sent.
    pub path: String,
    /// Header names lower-cased.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl Recorded {
    pub fn header(&self, name: &str) -> Option<&str> {
        let name = name.to_ascii_lowercase();
        self.headers
            .iter()
            .find(|(key, _)| *key == name)
            .map(|(_, value)| value.as_str())
    }

    pub fn body_json(&self) -> Value {
        serde_json::from_str(&self.body).expect("the request body is JSON")
    }

    /// The `opId`s of an upload request, in order.
    pub fn op_ids(&self) -> Vec<i64> {
        self.body_json()["ops"]
            .as_array()
            .expect("an upload body")
            .iter()
            .map(|op| op["opId"].as_i64().expect("an opId"))
            .collect()
    }
}

/// How the mock answers one request. Requests take the script's entries in
/// order, whatever their path; a request past the end gets `500`.
pub enum Reply {
    /// `200` with an `applied` result for every op in the upload.
    ApplyAll,
    /// `200`, every op applied except these indexes, which are rejected
    /// with the given code and reason.
    Reject(Vec<(usize, u16, &'static str)>),
    /// A fixed status and body.
    Raw(u16, String),
}

impl Reply {
    pub fn json(status: u16, body: Value) -> Self {
        Self::Raw(status, body.to_string())
    }

    pub fn raw(status: u16, body: &str) -> Self {
        Self::Raw(status, body.to_string())
    }

    fn answer(&self, request: &Recorded) -> (u16, String) {
        match self {
            Self::ApplyAll => (200, results(request, &[])),
            Self::Reject(rejected) => (200, results(request, rejected)),
            Self::Raw(status, body) => (*status, body.clone()),
        }
    }
}

/// `200` with an `applied` result for every op in `request`.
pub fn apply_all(request: &Recorded) -> String {
    results(request, &[])
}

fn results(request: &Recorded, rejected: &[(usize, u16, &'static str)]) -> String {
    let count = request.op_ids().len();
    let results: Vec<Value> = (0..count)
        .map(
            |index| match rejected.iter().find(|(i, _, _)| *i == index) {
                Some((_, code, reason)) => {
                    json!({ "status": "rejected", "code": code, "reason": reason })
                }
                None => json!({ "status": "applied" }),
            },
        )
        .collect();
    json!({ "results": results }).to_string()
}

/// A knorky API that answers from a script and records every request.
pub struct MockApi {
    pub base: String,
    requests: Arc<Mutex<Vec<Recorded>>>,
}

impl MockApi {
    pub fn start(script: Vec<Reply>) -> Self {
        let script = Mutex::new(script.into_iter());
        Self::start_with(move |request| match script.lock().unwrap().next() {
            Some(reply) => reply.answer(request),
            None => (
                500,
                r#"{"error":"the test script is exhausted"}"#.to_string(),
            ),
        })
    }

    /// Answers every request with whatever `answer` makes of it — for a
    /// server whose behaviour depends on the request, not on the order.
    pub fn start_with(answer: impl Fn(&Recorded) -> (u16, String) + Send + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a loopback port");
        let base = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = requests.clone();

        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let Some(request) = read_request(&stream) else {
                    continue;
                };
                let (status, body) = answer(&request);
                seen.lock().unwrap().push(request);
                write_response(&mut stream, status, &body);
            }
        });

        Self { base, requests }
    }

    pub fn requests(&self) -> Vec<Recorded> {
        self.requests.lock().unwrap().clone()
    }

    /// Only the upload requests.
    pub fn uploads(&self) -> Vec<Recorded> {
        self.requests()
            .into_iter()
            .filter(|r| r.path == "/sync/upload")
            .collect()
    }
}

/// Request line, headers and body, all off one buffered reader — see
/// `auth::access`'s mock for why a second reader would hang.
fn read_request(stream: &TcpStream) -> Option<Recorded> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    if reader.read_line(&mut line).ok()? == 0 {
        return None;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();

    let mut headers = Vec::new();
    let mut content_length = 0usize;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header).ok()? == 0 || header.trim().is_empty() {
            break;
        }
        if let Some((key, value)) = header.split_once(':') {
            let key = key.trim().to_ascii_lowercase();
            let value = value.trim().to_string();
            if key == "content-length" {
                content_length = value.parse().unwrap_or(0);
            }
            headers.push((key, value));
        }
    }
    let mut body = vec![0u8; content_length];
    reader.read_exact(&mut body).ok()?;
    Some(Recorded {
        method,
        path,
        headers,
        body: String::from_utf8_lossy(&body).into_owned(),
    })
}

fn write_response(stream: &mut TcpStream, status: u16, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status} Scripted\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

/// Hands out `token-1`, and `token-2`, `token-3`, … after each forced
/// refresh. Records every forced refresh and the token it named.
pub struct FakeTokens {
    current: Mutex<u32>,
    rejected: Mutex<Vec<Option<String>>>,
    failure: Option<AuthError>,
}

impl Default for FakeTokens {
    fn default() -> Self {
        Self::new()
    }
}

impl FakeTokens {
    pub fn new() -> Self {
        Self {
            current: Mutex::new(1),
            rejected: Mutex::new(Vec::new()),
            failure: None,
        }
    }

    /// Every call fails with `err`.
    pub fn failing(err: AuthError) -> Self {
        Self {
            failure: Some(err),
            ..Self::new()
        }
    }

    pub fn forced_count(&self) -> usize {
        self.rejected.lock().unwrap().len()
    }

    /// The token each forced refresh named as refused.
    pub fn rejected(&self) -> Vec<Option<String>> {
        self.rejected.lock().unwrap().clone()
    }
}

impl AccessTokenSource for FakeTokens {
    fn access_token<'a>(
        &'a self,
        force_refresh: bool,
        rejected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<String, AuthError>> {
        Box::pin(async move {
            if let Some(err) = &self.failure {
                return Err(err.clone());
            }
            let mut current = self.current.lock().unwrap();
            if force_refresh {
                self.rejected
                    .lock()
                    .unwrap()
                    .push(rejected.map(str::to_string));
                *current += 1;
            }
            Ok(format!("token-{current}"))
        })
    }
}
