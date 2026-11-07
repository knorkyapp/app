//! Share links: a signed-in user makes a link for one client, and whoever has
//! the link sees that client's page, and nothing else, without an account.

mod common;

use common::upload::{new_id, patch, put, Device, Harness};
use common::{free, set_capabilities, test_config, unique_user_id, MockIssuer, AUDIENCE};
use reqwest::StatusCode;
use serde_json::{json, Value};
use sync_api::routes::account_data::CONFIRM;
use sync_api::sealed::generate_secret_base64;

const T: &str = "2020-01-01T08:00:00.000Z";
const H: i64 = 3_600_000;
const WEB_APP: &str = "https://app.example.test";
/// Far enough back to be behind any clock the tests run on.
const MONTH: &str = "2020-03";

/// Words that must never reach the page.
const PRIVATE: [&str; 6] = [
    "SECRET-TASK-NOTE",
    "SECRET-ENTRY-NOTE",
    "Other Corp",
    "Other work",
    "Other live",
    "task_id",
];

struct Share {
    h: Harness,
    user: String,
    device: Device,
    client: String,
    other_client: String,
}

fn choices(show_amounts: bool, show_goals: bool) -> Value {
    json!({
        "show_amounts": show_amounts,
        "show_goals": show_goals,
        "start_month": "2020-02",
        "timezone": "Europe/Berlin",
    })
}

fn finished(op: i64, task: &str, start: &str, ms: i64, note: &str) -> Value {
    put(
        op,
        "time_entries",
        &new_id("entry"),
        json!({"task_id": task, "start_time": start, "end_time": start, "duration_ms": ms,
               "note": note, "created_at": T, "updated_at": T}),
    )
}

fn running(op: i64, task: &str, device: &Device) -> Value {
    put(
        op,
        "time_entries",
        &new_id("entry"),
        json!({"task_id": task, "start_time": T, "duration_ms": 0, "created_at": T, "updated_at": T,
               "owner_device_id": device.device_id, "heartbeat_at": T}),
    )
}

async fn harness(secret: bool, cors: bool) -> Harness {
    let mock = MockIssuer::start().await;
    let mut config = test_config(mock.base_url(), AUDIENCE, None);
    if secret {
        config.integration_key_secret = Some(generate_secret_base64());
    }
    if cors {
        config.cors_allowed_origins = vec![WEB_APP.to_string()];
    }
    Harness::from_parts(mock, config).await
}

impl Share {
    /// Two clients of one account, with finished and running time on each.
    async fn start(label: &str) -> Share {
        let h = harness(true, true).await;
        let user = unique_user_id(label);
        let device = h.device(&user, "desk");
        let (client, other_client) = (new_id("client"), new_id("client"));
        let (project, other_project) = (new_id("project"), new_id("project"));
        let (task, live, other, other_live) = (
            new_id("task"),
            new_id("task"),
            new_id("task"),
            new_id("task"),
        );
        let ws = device.workspace.clone();
        h.upload_ok(
            &device,
            json!([
                put(1, "clients", &client, json!({"workspace_id": ws, "name": "Acme", "color": "#123456", "hourly_rate_cents": 8000, "created_at": T, "updated_at": T})),
                put(2, "clients", &other_client, json!({"workspace_id": ws, "name": "Other Corp", "color": "#000", "created_at": T, "updated_at": T})),
                put(3, "projects", &project, json!({"workspace_id": ws, "client_id": client, "name": "Website", "color": "#000", "created_at": T, "updated_at": T})),
                put(4, "projects", &other_project, json!({"workspace_id": ws, "client_id": other_client, "name": "Other project", "color": "#000", "created_at": T, "updated_at": T})),
                put(5, "tasks", &task, json!({"project_id": project, "title": "Build page", "notes": "SECRET-TASK-NOTE", "created_at": T, "updated_at": T})),
                put(6, "tasks", &live, json!({"project_id": project, "title": "Acme live", "created_at": T, "updated_at": T})),
                put(7, "tasks", &other, json!({"project_id": other_project, "title": "Other work", "created_at": T, "updated_at": T})),
                put(8, "tasks", &other_live, json!({"project_id": other_project, "title": "Other live", "created_at": T, "updated_at": T})),
                finished(9, &task, "2020-03-10T09:00:00.000Z", 2 * H, "SECRET-ENTRY-NOTE"),
                finished(10, &other, "2020-03-10T12:00:00.000Z", 5 * H, ""),
                // April: must not count in March
                finished(11, &task, "2020-04-01T09:00:00.000Z", H, ""),
                running(12, &live, &device),
                running(13, &other_live, &device),
                put(14, "client_goals", &new_id("goal"), json!({"client_id": client, "label": "Minimum", "minutes": 600, "created_at": T, "updated_at": T})),
            ]),
        )
        .await;
        Share {
            h,
            user,
            device,
            client,
            other_client,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.h.addr)
    }

    fn owner(&self) -> String {
        self.device.token.clone()
    }

    async fn put_link_as(&self, token: &str, client: &str, body: &Value) -> (StatusCode, Value) {
        let response = self
            .h
            .client
            .put(self.url(&format!("/account/share-links/{client}")))
            .bearer_auth(token)
            .json(body)
            .send()
            .await
            .unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    /// Makes or changes the client's link; its token.
    async fn link(&self, body: &Value) -> String {
        let (status, row) = self.put_link_as(&self.owner(), &self.client, body).await;
        assert_eq!(status, StatusCode::OK, "{row}");
        let url = row["url"].as_str().expect("a link's address");
        let (page, token) = url.split_once('#').expect("the token follows the #");
        assert_eq!(page, format!("{WEB_APP}/share"));
        token.to_string()
    }

    async fn page(&self, token: &str, month: Option<&str>) -> (StatusCode, String) {
        let path = month.map_or("/share".to_string(), |m| format!("/share?month={m}"));
        let response = self
            .h
            .client
            .get(self.url(&path))
            .bearer_auth(token)
            .send()
            .await
            .unwrap();
        let status = response.status();
        (status, response.text().await.unwrap_or_default())
    }

    async fn page_ok(&self, token: &str, month: Option<&str>) -> Value {
        let (status, text) = self.page(token, month).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        serde_json::from_str(&text).unwrap()
    }

    async fn revoke(&self, client: &str) -> StatusCode {
        self.h
            .client
            .delete(self.url(&format!("/account/share-links/{client}")))
            .bearer_auth(self.owner())
            .send()
            .await
            .unwrap()
            .status()
    }

    async fn list(&self) -> (StatusCode, Value) {
        let response = self
            .h
            .client
            .get(self.url("/account/share-links"))
            .bearer_auth(self.owner())
            .send()
            .await
            .unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }
}

#[tokio::test]
async fn the_page_shows_that_clients_work_and_nothing_private() {
    let s = Share::start("share-page").await;
    let token = s.link(&choices(false, false)).await;

    let (status, text) = s.page(&token, Some(MONTH)).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    for word in PRIVATE {
        assert!(!text.contains(word), "{word} leaked: {text}");
    }
    assert!(!text.contains(&s.user), "the owner's id leaked: {text}");
    assert!(!text.contains(&s.client), "an id leaked: {text}");

    let page: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(page["client"], "Acme");
    assert_eq!(page["color"], "#123456");
    assert_eq!(page["month"], MONTH);
    assert_eq!(page["first_month"], "2020-02");
    assert_eq!(page["tracked_ms"], 2 * H);
    assert_eq!(page["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(page["tasks"][0]["task"], "Build page");
    assert_eq!(page["tasks"][0]["project"], "Website");
    assert_eq!(page["tasks"][0]["tracked_ms"], 2 * H);
    assert_eq!(
        page["working_now"],
        json!([{"task": "Acme live", "project": "Website"}])
    );
}

#[tokio::test]
async fn amounts_and_goals_appear_only_when_chosen() {
    let s = Share::start("share-choices").await;
    let token = s.link(&choices(false, false)).await;

    let hidden = s.page_ok(&token, Some(MONTH)).await;
    for field in ["amount_cents", "currency", "goals"] {
        assert!(hidden.get(field).is_none(), "{field}: {hidden}");
    }
    assert!(hidden["tasks"][0].get("amount_cents").is_none(), "{hidden}");

    s.link(&choices(true, true)).await;
    let shown = s.page_ok(&token, Some(MONTH)).await;
    assert_eq!(shown["amount_cents"], 16_000);
    assert_eq!(shown["currency"], "EUR");
    assert_eq!(shown["tasks"][0]["amount_cents"], 16_000);
    assert_eq!(
        shown["goals"],
        json!([{"label": "Minimum", "minutes": 600}])
    );
    assert!(
        !shown.to_string().contains("8000"),
        "the rate leaked: {shown}"
    );
}

#[tokio::test]
async fn a_link_shows_only_months_from_its_start() {
    let s = Share::start("share-months").await;
    let token = s.link(&choices(false, false)).await;

    let april = s.page_ok(&token, Some("2020-04")).await;
    assert_eq!(april["tracked_ms"], H);
    let february = s.page_ok(&token, Some("2020-02")).await;
    assert_eq!(february["tracked_ms"], 0);
    assert_eq!(february["tasks"], json!([]));

    for month in ["2020-01", "2999-01", "nonsense"] {
        let (status, text) = s.page(&token, Some(month)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{month}: {text}");
    }
}

#[tokio::test]
async fn changing_a_link_keeps_its_token_and_revoking_ends_it() {
    let s = Share::start("share-revoke").await;
    let token = s.link(&choices(false, false)).await;
    assert_eq!(s.link(&choices(true, false)).await, token, "same link");

    let (status, list) = s.list().await;
    assert_eq!(status, StatusCode::OK);
    let links = list["links"].as_array().unwrap();
    assert_eq!(links.len(), 1, "{list}");
    assert_eq!(links[0]["client_id"], s.client.as_str());
    assert_eq!(links[0]["show_amounts"], true);
    assert_eq!(
        links[0]["url"],
        format!("{WEB_APP}/share#{token}"),
        "the owner can copy it again"
    );

    assert_eq!(s.revoke(&s.client).await, StatusCode::NO_CONTENT);
    assert_eq!(s.page(&token, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(s.revoke(&s.client).await, StatusCode::NOT_FOUND);

    let fresh = s.link(&choices(false, false)).await;
    assert_ne!(fresh, token, "a new link has a new token");
}

#[tokio::test]
async fn only_a_links_own_token_opens_the_page() {
    let s = Share::start("share-tokens").await;
    let token = s.link(&choices(false, false)).await;
    let api_key = sync_api::api_keys::create(&s.h.pool, &s.user, "test", None)
        .await
        .unwrap()
        .key;
    let wrong = format!("kns_{}", "a".repeat(40));
    for bad in [wrong.as_str(), api_key.as_str(), s.owner().as_str()] {
        assert_eq!(s.page(bad, None).await.0, StatusCode::NOT_FOUND, "{bad}");
    }
    let without = s.h.client.get(s.url("/share")).send().await.unwrap();
    assert_eq!(without.status(), StatusCode::NOT_FOUND);

    // and the link's token opens nothing else
    let elsewhere =
        s.h.client
            .get(s.url("/account/share-links"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
    assert_eq!(elsewhere.status(), StatusCode::UNAUTHORIZED);
    let api =
        s.h.client
            .get(s.url("/account/api-keys"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
    assert_eq!(api.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn the_answer_is_neither_cached_nor_indexed() {
    let s = Share::start("share-headers").await;
    let token = s.link(&choices(false, false)).await;
    let response =
        s.h.client
            .get(s.url("/share"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert_eq!(response.headers()["x-robots-tag"], "noindex");

    // refusals too
    let wrong = format!("kns_{}", "a".repeat(40));
    for (token, path, status) in [
        (wrong.as_str(), "/share", StatusCode::NOT_FOUND),
        (
            token.as_str(),
            "/share?month=1999-01",
            StatusCode::BAD_REQUEST,
        ),
    ] {
        let response =
            s.h.client
                .get(s.url(path))
                .bearer_auth(token)
                .send()
                .await
                .unwrap();
        assert_eq!(response.status(), status, "{path}");
        assert_eq!(response.headers()["cache-control"], "no-store", "{path}");
        assert_eq!(response.headers()["x-robots-tag"], "noindex", "{path}");
    }
}

#[tokio::test]
async fn every_link_that_does_not_work_answers_the_same() {
    let s = Share::start("share-same").await;
    let revoked = s.link(&choices(false, false)).await;
    assert_eq!(s.revoke(&s.client).await, StatusCode::NO_CONTENT);
    let wrong = format!("kns_{}", "a".repeat(40));
    let unknown = s.page(&wrong, None).await;
    assert_eq!(unknown.0, StatusCode::NOT_FOUND);
    assert_eq!(s.page(&revoked, None).await, unknown);
    assert_eq!(s.page("not-a-token", None).await, unknown);
}

#[tokio::test]
async fn an_address_guessing_past_its_limit_is_refused_even_a_right_token() {
    let s = Share::start("share-limit").await;
    let token = s.link(&choices(false, false)).await;
    // a working link is not counted against the address (kept under the
    // global per-address limit, which would answer 429 on its own)
    for _ in 0..10 {
        assert_eq!(s.page(&token, None).await.0, StatusCode::OK);
    }
    let wrong = format!("kns_{}", "b".repeat(40));
    let mut refused = None;
    for _ in 0..300 {
        let (status, text) = s.page(&wrong, None).await;
        if status == StatusCode::TOO_MANY_REQUESTS {
            refused = Some(text);
            break;
        }
        assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
    }
    let refused = refused.expect("bad tokens are limited");
    assert!(
        refused.contains("slow down"),
        "the share limit, not the global one: {refused}"
    );
    let (status, text) = s.page(&token, None).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{text}");
    assert!(text.contains("slow down"), "{text}");
}

#[tokio::test]
async fn a_deleted_clients_link_stops_working() {
    let s = Share::start("share-deleted").await;
    let token = s.link(&choices(false, false)).await;
    s.h.upload_ok(
        &s.device,
        json!([patch(
            1,
            "clients",
            &s.client,
            json!({"deleted_at": T, "updated_at": T})
        )]),
    )
    .await;
    assert_eq!(s.page(&token, None).await.0, StatusCode::NOT_FOUND);
    let (_, list) = s.list().await;
    assert_eq!(list["links"], json!([]));
    assert_eq!(links_of(&s).await, 0, "the link is gone, not only hidden");
}

#[tokio::test]
async fn deleting_a_workspace_deletes_its_clients_links() {
    let s = Share::start("share-workspace").await;
    let token = s.link(&choices(false, false)).await;
    s.h.upload_ok(
        &s.device,
        json!([patch(
            1,
            "workspaces",
            &s.device.workspace,
            json!({"deleted_at": T, "updated_at": T})
        )]),
    )
    .await;
    assert_eq!(s.page(&token, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(links_of(&s).await, 0);
}

#[tokio::test]
async fn deleting_another_client_keeps_this_link() {
    let s = Share::start("share-other-deleted").await;
    let token = s.link(&choices(false, false)).await;
    s.h.upload_ok(
        &s.device,
        json!([patch(
            1,
            "clients",
            &s.other_client,
            json!({"deleted_at": T, "updated_at": T})
        )]),
    )
    .await;
    assert_eq!(s.page(&token, None).await.0, StatusCode::OK);
    assert_eq!(links_of(&s).await, 1);
}

/// How many link rows the account has.
async fn links_of(s: &Share) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM share_links WHERE user_id = $1")
        .bind(&s.user)
        .fetch_one(&s.h.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_plan_without_the_feature_stops_the_link_and_can_still_revoke() {
    let s = Share::start("share-plan").await;
    let token = s.link(&choices(false, false)).await;
    set_capabilities(&s.h.pool, &s.user, free()).await;

    assert_eq!(s.page(&token, None).await.0, StatusCode::NOT_FOUND);
    let (status, _) = s
        .put_link_as(&s.owner(), &s.other_client, &choices(false, false))
        .await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(s.list().await.0, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(s.revoke(&s.client).await, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn nobody_links_another_accounts_client() {
    let s = Share::start("share-owner").await;
    let stranger = s.h.mock.token(&unique_user_id("stranger"), AUDIENCE, 300);
    let (status, _) = s
        .put_link_as(&stranger, &s.client, &choices(false, false))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = s
        .put_link_as(&s.owner(), "no-such-client", &choices(false, false))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn bad_choices_are_refused() {
    let s = Share::start("share-bad").await;
    let token = s.owner();
    for body in [
        json!({"show_amounts": "yes", "show_goals": false, "start_month": "2020-02", "timezone": "Europe/Berlin"}),
        json!({"show_amounts": false, "show_goals": false, "start_month": "February", "timezone": "Europe/Berlin"}),
        json!({"show_amounts": false, "show_goals": false, "start_month": "2999-01", "timezone": "Europe/Berlin"}),
        json!({"show_amounts": false, "show_goals": false, "start_month": "2020-02", "timezone": "Mars/Base"}),
        json!({"show_amounts": false}),
    ] {
        let (status, answer) = s.put_link_as(&token, &s.client, &body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {answer}");
    }
}

#[tokio::test]
async fn deleting_all_data_deletes_the_links() {
    let s = Share::start("share-wipe").await;
    let token = s.link(&choices(false, false)).await;
    let response =
        s.h.client
            .delete(s.url("/sync/data"))
            .bearer_auth(s.owner())
            .json(&json!({ "confirm": CONFIRM }))
            .send()
            .await
            .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(s.page(&token, None).await.0, StatusCode::NOT_FOUND);
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM share_links WHERE user_id = $1")
        .bind(&s.user)
        .fetch_one(&s.h.pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn a_server_without_the_setup_makes_no_links() {
    for (secret, cors) in [(false, true), (true, false)] {
        let h = harness(secret, cors).await;
        let user = unique_user_id("share-setup");
        let device = h.device(&user, "desk");
        let response = h
            .client
            .put(format!("http://{}/account/share-links/some-client", h.addr))
            .bearer_auth(&device.token)
            .json(&choices(false, false))
            .send()
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::SERVICE_UNAVAILABLE,
            "secret {secret}, cors {cors}"
        );
    }
}

#[tokio::test]
async fn a_link_whose_seal_no_longer_opens_is_listed_without_an_address() {
    let s = Share::start("share-seal").await;
    let token = s.link(&choices(false, false)).await;
    sqlx::query("UPDATE share_links SET token_sealed = '\\x00' WHERE user_id = $1")
        .bind(&s.user)
        .execute(&s.h.pool)
        .await
        .unwrap();
    let (_, list) = s.list().await;
    assert_eq!(list["links"][0]["url"], Value::Null, "{list}");
    // the token itself still works: the hash answers requests
    assert_eq!(s.page(&token, None).await.0, StatusCode::OK);
}
