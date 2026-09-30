//! `GET /sync/history`: a row's log entries come back newest first with
//! `previous` filled in from the row's state before the edit; another user's
//! history for the same table/id is always empty; an unknown table is `400`;
//! a missing or malformed `table`/`rowId` query string is `400` with the
//! same JSON error envelope as the rest of the API. Also covers two things
//! that apply to every route, not just this one: the router's request body
//! limit (a body over 4 MiB is `413`) and request-id tracing (every response
//! carries `x-request-id`, and a caller-supplied one is echoed unchanged).

mod common;

use common::unique_user_id;
use common::upload::{new_id, patch, task_put, Harness};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

#[tokio::test]
async fn history_is_newest_first_with_previous_filled_in_from_the_prior_edit() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("history-owner"), "desktop");
    let task = new_id("task");

    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;
    h.upload_ok(
        &device,
        json!([patch(2, "tasks", &task, json!({ "title": "Renamed" }))]),
    )
    .await;

    let (status, body) = h.history(&device, "tasks", &task).await;
    assert_eq!(status, reqwest::StatusCode::OK, "{body}");
    let changes = body["changes"].as_array().expect("a changes array");
    assert_eq!(changes.len(), 2, "{changes:?}");

    assert_eq!(changes[0]["operation"], "PATCH");
    assert_eq!(changes[0]["status"], "applied");
    assert_eq!(changes[0]["changed"], json!({ "title": "Renamed" }));
    assert_eq!(changes[0]["previous"], json!({ "title": "Original" }));

    assert_eq!(changes[1]["operation"], "PUT");
    assert_eq!(changes[1]["status"], "applied");
    assert!(
        changes[1]["previous"].is_null(),
        "the row didn't exist yet: {}",
        changes[1]
    );

    let newest = changes[0]["seq"].as_i64().expect("a seq");
    let oldest = changes[1]["seq"].as_i64().expect("a seq");
    assert!(newest > oldest, "expected newest first: {changes:?}");
}

#[tokio::test]
async fn another_users_history_for_the_same_row_id_is_empty() {
    let h = Harness::start().await;
    let owner = h.device(&unique_user_id("history-owner"), "desktop");
    let stranger = h.device(&unique_user_id("history-stranger"), "desktop");
    let task = new_id("task");

    h.upload_ok(&owner, json!([task_put(&owner, 1, &task, "Mine")]))
        .await;

    let (status, body) = h.history(&stranger, "tasks", &task).await;
    assert_eq!(status, reqwest::StatusCode::OK, "{body}");
    assert_eq!(body["changes"].as_array(), Some(&vec![]), "{body}");
}

#[tokio::test]
async fn an_unknown_table_is_rejected_with_400() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("history-unknown-table"), "desktop");

    let (status, body) = h.history(&device, "not_a_real_table", "whatever").await;

    assert_eq!(status, reqwest::StatusCode::BAD_REQUEST, "{body}");
}

#[tokio::test]
async fn missing_or_malformed_query_params_are_rejected_with_400_and_a_json_error() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("history-bad-params"), "desktop");

    // No query string at all, and each half-supplied case.
    for query in ["", "?table=tasks", "?rowId=whatever"] {
        let response = h
            .client
            .get(format!("http://{}/sync/history{query}", h.addr))
            .header(
                reqwest::header::AUTHORIZATION,
                format!("Bearer {}", device.token),
            )
            .send()
            .await
            .expect("the test app responds");

        assert_eq!(
            response.status(),
            reqwest::StatusCode::BAD_REQUEST,
            "{query}"
        );
        let body: serde_json::Value = response.json().await.expect("a JSON body");
        assert!(body["error"].is_string(), "{query}: {body}");
    }
}

#[tokio::test]
async fn responses_carry_an_x_request_id_header() {
    let h = Harness::start().await;

    let response = h
        .client
        .get(format!("http://{}/health", h.addr))
        .send()
        .await
        .expect("the test app responds");

    let request_id = response
        .headers()
        .get("x-request-id")
        .expect("an x-request-id header");
    assert!(!request_id.is_empty(), "expected a non-empty request id");
}

#[tokio::test]
async fn an_incoming_x_request_id_is_propagated_unchanged() {
    let h = Harness::start().await;

    let response = h
        .client
        .get(format!("http://{}/health", h.addr))
        .header("x-request-id", "caller-supplied-id")
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(
        response.headers().get("x-request-id").unwrap(),
        "caller-supplied-id"
    );
}

#[tokio::test]
async fn a_body_over_the_limit_is_rejected_with_413() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("oversized-body"), "desktop");

    // The body-limit layer rejects on a `Content-Length` over the limit
    // alone, before ever reading a byte of body — so this only has to
    // *declare* an oversized body, never actually send 5 MiB of one. A real
    // client that did send the whole thing would race the server's early
    // `413` against its own still-in-flight write; neither hyper's client
    // nor reqwest implements `Expect: 100-continue` to avoid that race, and
    // on Windows the loser is a connection reset, not a readable
    // response — exactly what the body-limit layer's own docs warn a server
    // must guard against on its side. Talking raw HTTP/1.1 here sidesteps
    // the client-side gap entirely.
    let mut stream = TcpStream::connect(h.addr)
        .await
        .expect("connecting to the test app");
    let request = format!(
        "POST /sync/upload HTTP/1.1\r\n\
         Host: {}\r\n\
         Authorization: Bearer {}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         \r\n",
        h.addr,
        device.token,
        5 * 1024 * 1024,
    );
    stream
        .write_all(request.as_bytes())
        .await
        .expect("writing the request head");

    let mut buf = [0u8; 512];
    let n = stream
        .read(&mut buf)
        .await
        .expect("reading the response head");
    let response = String::from_utf8_lossy(&buf[..n]);

    assert!(
        response.starts_with("HTTP/1.1 413"),
        "expected 413, got: {response}"
    );
}
