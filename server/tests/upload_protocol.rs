//! `POST /sync/upload`'s request-level answers, before any op is applied:
//! `401` without a token, `426` for a protocol version outside the range the
//! server takes, `400` without the protocol, device or client header or with
//! a body that is not a batch, and `413` above 500 ops (500 itself is fine).
//! Also: an upload sends only the columns it changed, so a column it leaves
//! out keeps its value.

mod common;

use common::unique_user_id;
use common::upload::{applied, delete, new_id, patch, put, Harness, PROTOCOL};
use reqwest::StatusCode;
use serde_json::{json, Value};

/// A request with a valid token and exactly the headers in `headers`.
fn request(h: &Harness, token: &str, headers: &[(&str, &str)]) -> reqwest::RequestBuilder {
    let mut builder = h
        .client
        .post(h.url())
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"));
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    builder
}

const ALL_HEADERS: [(&str, &str); 3] = [
    ("X-Sync-Protocol", PROTOCOL),
    ("X-Sync-Device", "device-1"),
    ("X-Sync-Client", "client-1"),
];

fn empty_batch() -> Value {
    json!({ "ops": [] })
}

#[tokio::test]
async fn no_token_is_401() {
    let h = Harness::start().await;

    let response = h
        .client
        .post(h.url())
        .header("X-Sync-Protocol", PROTOCOL)
        .header("X-Sync-Device", "device-1")
        .header("X-Sync-Client", "client-1")
        .json(&empty_batch())
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

/// An app older than the oldest protocol the server takes, a header that is
/// no version, and an app newer than this server: each is told which
/// protocols the server takes, and who has to update.
#[tokio::test]
async fn a_protocol_outside_the_range_is_426_with_the_range() {
    for (version, error) in [
        ("4", "unsupported sync protocol; update the app"),
        ("11", "unsupported sync protocol; update the app"),
        ("12", "unsupported sync protocol; update the app"),
        ("four", "unsupported sync protocol; update the app"),
        (
            "21",
            "the sync server is older than the app; update the server",
        ),
    ] {
        let response = upload_with(version).await;
        assert_eq!(response.status(), StatusCode::UPGRADE_REQUIRED, "{version}");
        let body: Value = response.json().await.expect("a JSON body");
        assert_eq!(
            body,
            json!({ "error": error, "minProtocol": 13, "protocol": 20 }),
            "{version}"
        );
    }
}

/// Protocol 13 is the oldest the server takes: from it on the app knows the
/// account's plan and its refusals, and that a task field can belong to a
/// client or a project. Protocol 14 only added a task's due date, which a
/// build at 13 neither sends nor clears; 15 only added the dashboard's
/// widgets, a table an older build never writes; 16 only a task's star and
/// My Day, which an older build neither sends nor clears; 17 only a task's
/// number, which no build sends; 18 only the notes table, which an older
/// build never writes; 19 only a note's pin and colour, which an older build
/// neither sends nor clears; 20 only until when an agent counts as working,
/// which no build sends.
#[tokio::test]
async fn protocols_13_to_20_are_accepted() {
    assert_eq!(upload_with("13").await.status(), StatusCode::OK);
    assert_eq!(upload_with("14").await.status(), StatusCode::OK);
    assert_eq!(upload_with("15").await.status(), StatusCode::OK);
    assert_eq!(upload_with("16").await.status(), StatusCode::OK);
    assert_eq!(upload_with("17").await.status(), StatusCode::OK);
    assert_eq!(upload_with("18").await.status(), StatusCode::OK);
    assert_eq!(upload_with("19").await.status(), StatusCode::OK);
    assert_eq!(upload_with("20").await.status(), StatusCode::OK);
}

/// A build before protocol 12 does not know the account's plan: it would show
/// a plan refusal as an unexplained lost change. Its upload is refused as a
/// whole, so nothing it sends is applied either.
#[tokio::test]
async fn an_app_on_protocol_11_is_told_to_update_and_nothing_is_applied() {
    let h = Harness::start().await;
    let user = unique_user_id("proto-11");
    let device = h.device(&user, "desktop");
    let ops = json!([delete(1, "task_tags", &new_id("tt"))]);

    let (status, body) = h.upload_as(&device, "11", ops).await;

    assert_eq!(status, StatusCode::UPGRADE_REQUIRED);
    assert_eq!(body["error"], "unsupported sync protocol; update the app");
    assert_eq!(h.log_count(&user).await, 0);
}

/// A patch that leaves out a day's own time keeps it: switching the day off
/// and on again keeps the minutes, and a day added without them has none.
#[tokio::test]
async fn a_patch_without_the_own_time_keeps_it() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("keep-minutes"), "desktop");
    let (day, added) = (new_id("wd"), new_id("wd"));
    let stamp = "2026-11-02T08:00:00.000Z";
    let row = |date: &str| {
        json!({ "day": date, "working": 1, "created_at": stamp,
                                    "updated_at": stamp, "deleted_at": null })
    };
    let mut own = row("2026-11-02");
    own["minutes"] = json!(240);
    let (status, body) = h
        .upload(&device, json!([put(1, "working_days", &day, own)]))
        .await;
    assert_eq!(
        (status, body),
        (StatusCode::OK, json!({ "results": [applied()] }))
    );

    let old = |n: i64, working: i64, at: &str| {
        patch(
            n,
            "working_days",
            &day,
            json!({ "working": working, "updated_at": at }),
        )
    };
    let (status, body) = h
        .upload(
            &device,
            json!([
                old(2, 0, "2026-11-02T09:00:00.000Z"),
                old(3, 1, "2026-11-02T10:00:00.000Z"),
                put(4, "working_days", &added, row("2026-11-03")),
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        json!({ "results": [applied(), applied(), applied()] })
    );

    let kept = h.row("working_days", &day).await.expect("the day's row");
    assert_eq!(
        (kept["working"].clone(), kept["minutes"].clone()),
        (json!(1), json!(240))
    );
    let new = h
        .row("working_days", &added)
        .await
        .expect("the added day's row");
    assert_eq!(new["minutes"], Value::Null);
}

/// A patch that renames a client leaves out its sevDesk and easybill
/// contacts, and keeps them.
#[tokio::test]
async fn a_patch_without_the_invoice_contacts_keeps_them() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("keep-contacts"), "desktop");
    let (ws, client) = (new_id("ws"), new_id("cl"));
    let stamp = "2026-11-02T08:00:00.000Z";
    let (status, body) = h
        .upload(
            &device,
            json!([
                put(
                    1,
                    "workspaces",
                    &ws,
                    json!({ "name": "W", "color": "#000000", "icon": "",
                    "sort_order": 0, "archived": 0, "created_at": stamp, "updated_at": stamp,
                    "deleted_at": null })
                ),
                put(
                    2,
                    "clients",
                    &client,
                    json!({ "workspace_id": ws, "name": "Acme",
                    "color": "#000000", "icon": "", "currency": "EUR", "tax_type": "net",
                    "tax_rate_percentage": 19, "archived": 0,
                    "sevdesk_contact_id": "123", "easybill_customer_id": "456",
                    "created_at": stamp, "updated_at": stamp, "deleted_at": null })
                ),
            ]),
        )
        .await;
    assert_eq!(
        (status, body),
        (StatusCode::OK, json!({ "results": [applied(), applied()] }))
    );

    let rename = patch(
        3,
        "clients",
        &client,
        json!({ "name": "Acme GmbH", "updated_at": "2026-11-02T09:00:00.000Z" }),
    );
    let (status, body) = h.upload(&device, json!([rename])).await;
    assert_eq!(
        (status, body),
        (StatusCode::OK, json!({ "results": [applied()] }))
    );

    let kept = h.row("clients", &client).await.expect("the client's row");
    assert_eq!(
        (
            kept["name"].clone(),
            kept["sevdesk_contact_id"].clone(),
            kept["easybill_customer_id"].clone()
        ),
        (json!("Acme GmbH"), json!("123"), json!("456"))
    );
}

/// A patch that renames a workspace leaves out "in daily total", and keeps
/// the box as it was.
#[tokio::test]
async fn a_patch_without_the_daily_total_box_keeps_it() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("keep-daily-total"), "desktop");
    let ws = new_id("ws");
    let stamp = "2026-11-02T08:00:00.000Z";
    let (status, body) = h
        .upload(
            &device,
            json!([put(
                1,
                "workspaces",
                &ws,
                json!({ "name": "Private", "color": "#000000", "icon": "",
                "sort_order": 0, "archived": 0, "in_daily_total": 0,
                "created_at": stamp, "updated_at": stamp, "deleted_at": null })
            )]),
        )
        .await;
    assert_eq!(
        (status, body),
        (StatusCode::OK, json!({ "results": [applied()] }))
    );

    let rename = patch(
        2,
        "workspaces",
        &ws,
        json!({ "name": "Own", "updated_at": "2026-11-02T09:00:00.000Z" }),
    );
    let (status, body) = h.upload(&device, json!([rename])).await;
    assert_eq!(
        (status, body),
        (StatusCode::OK, json!({ "results": [applied()] }))
    );

    let kept = h.row("workspaces", &ws).await.expect("the row");
    assert_eq!(
        (kept["name"].clone(), kept["in_daily_total"].clone()),
        (json!("Own"), json!(0))
    );
}

async fn upload_with(version: &str) -> reqwest::Response {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    request(
        &h,
        &token,
        &[
            ("X-Sync-Protocol", version),
            ("X-Sync-Device", "device-1"),
            ("X-Sync-Client", "client-1"),
        ],
    )
    .json(&empty_batch())
    .send()
    .await
    .expect("the test app responds")
}

#[tokio::test]
async fn a_missing_protocol_header_is_400() {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    let response = request(&h, &token, &ALL_HEADERS[1..])
        .json(&empty_batch())
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_missing_device_or_client_header_is_400() {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    for missing in ["X-Sync-Device", "X-Sync-Client"] {
        let headers: Vec<(&str, &str)> = ALL_HEADERS
            .iter()
            .filter(|(name, _)| *name != missing)
            .copied()
            .collect();
        let response = request(&h, &token, &headers)
            .json(&empty_batch())
            .send()
            .await
            .expect("the test app responds");

        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "without {missing}"
        );
    }
}

#[tokio::test]
async fn a_body_that_is_not_a_batch_is_400() {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    for body in ["not json", r#"{"ops": 5}"#, r#"{"nothing": []}"#] {
        let response = request(&h, &token, &ALL_HEADERS)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .expect("the test app responds");

        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "body {body}");
    }
}

#[tokio::test]
async fn an_empty_batch_answers_no_results() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("empty"), "desktop");

    let (status, body) = h.upload(&device, json!([])).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!({ "results": [] }));
}

#[tokio::test]
async fn five_hundred_and_one_ops_is_413_and_nothing_is_applied() {
    let h = Harness::start().await;
    let user = unique_user_id("too-many");
    let device = h.device(&user, "desktop");
    let ops: Vec<Value> = (1..=501)
        .map(|n| delete(n, "task_tags", &new_id("tt")))
        .collect();

    let (status, _) = h.upload(&device, json!(ops)).await;

    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(h.log_count(&user).await, 0);
}

#[tokio::test]
async fn five_hundred_ops_are_accepted() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("five-hundred"), "desktop");
    // Ops without an `opId` are rejected before touching the database, which
    // keeps this boundary check fast; the count is what is under test.
    let ops: Vec<Value> = (1..=500)
        .map(|_| json!({ "op": "DELETE", "table": "task_tags", "id": new_id("tt"), "data": null }))
        .collect();

    let (status, body) = h.upload(&device, json!(ops)).await;

    assert_eq!(status, StatusCode::OK);
    let results = body["results"].as_array().expect("a results array");
    assert_eq!(results.len(), 500);
    assert!(results
        .iter()
        .all(|r| r["status"] == "rejected" && r["code"] == 400));
}
