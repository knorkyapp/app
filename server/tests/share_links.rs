//! Share links: a signed-in user makes links for one client, each showing the
//! sections it was made with, and whoever has a link sees that page, and
//! nothing else, without an account.

mod common;

use common::upload::{applied, new_id, patch, put, Device, Harness};
use common::{free, set_capabilities, test_config, unique_user_id, MockIssuer, AUDIENCE};
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};
use sync_api::routes::account_data::CONFIRM;
use sync_api::sealed::generate_secret_base64;
use sync_api::share_links::MAX_PER_CLIENT;

const T: &str = "2020-01-01T08:00:00.000Z";
const H: i64 = 3_600_000;
const WEB_APP: &str = "https://app.example.test";
/// Far enough back to be behind any clock the tests run on.
const MONTH: &str = "2020-03";
const LABEL: &str = "LINK-LABEL-FOR-OWNER";
const ALL: [&str; 3] = ["working", "month", "goals"];

/// Words that must never reach the page.
const PRIVATE: [&str; 7] = [
    "SECRET-TASK-NOTE",
    "SECRET-ENTRY-NOTE",
    "Other Corp",
    "Other work",
    "Other live",
    "task_id",
    LABEL,
];

struct Share {
    h: Harness,
    user: String,
    device: Device,
    client: String,
    other_client: String,
}

/// A link made: its id and its token.
struct Link {
    id: String,
    token: String,
}

fn choices(sections: &[&str], show_amounts: bool) -> Value {
    json!({
        "label": LABEL,
        "sections": sections,
        "show_amounts": show_amounts,
        "start_month": "2020-02",
        "timezone": "Europe/Berlin",
    })
}

fn for_client(body: &Value, client: &str) -> Value {
    let mut body = body.clone();
    body["client_id"] = json!(client);
    body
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

fn token_of(row: &Value) -> String {
    let url = row["url"].as_str().expect("a link's address");
    let (page, token) = url.split_once('#').expect("the token follows the #");
    assert_eq!(page, format!("{WEB_APP}/share"));
    token.to_string()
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
                // two issues on one task, in the order they were linked, and
                // one whose address is not a web address
                put(15, "task_links", &format!("{task}:linear:u-1"), json!({"task_id": task, "source": "linear", "external_id": "u-1", "identifier": "ENG-1", "url": "https://linear.app/x/issue/ENG-1", "linked_at": T})),
                put(16, "task_links", &format!("{task}:github:o/site#42"), json!({"task_id": task, "source": "github", "external_id": "o/site#42", "identifier": "site#42", "url": "https://github.com/o/site/pull/42", "linked_at": "2020-01-02T08:00:00.000Z"})),
                put(17, "task_links", &format!("{task}:linear:u-2"), json!({"task_id": task, "source": "linear", "external_id": "u-2", "identifier": "ENG-2", "url": "javascript:alert(1)", "linked_at": "2020-01-03T08:00:00.000Z"})),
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

    async fn send(
        &self,
        method: Method,
        path: &str,
        token: &str,
        body: Option<&Value>,
    ) -> (StatusCode, Value) {
        let mut request = self
            .h
            .client
            .request(method, self.url(path))
            .bearer_auth(token);
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    async fn create_as(&self, token: &str, client: &str, body: &Value) -> (StatusCode, Value) {
        let body = for_client(body, client);
        self.send(Method::POST, "/account/share-links", token, Some(&body))
            .await
    }

    async fn change_as(&self, token: &str, id: &str, body: &Value) -> (StatusCode, Value) {
        let path = format!("/account/share-links/{id}");
        self.send(Method::PUT, &path, token, Some(body)).await
    }

    /// Makes a new link to the client.
    async fn link(&self, body: &Value) -> Link {
        let (status, row) = self.create_as(&self.owner(), &self.client, body).await;
        assert_eq!(status, StatusCode::OK, "{row}");
        Link {
            id: row["id"].as_str().expect("an id").to_string(),
            token: token_of(&row),
        }
    }

    /// Changes link `id`; its token.
    async fn change(&self, id: &str, body: &Value) -> String {
        let (status, row) = self.change_as(&self.owner(), id, body).await;
        assert_eq!(status, StatusCode::OK, "{row}");
        token_of(&row)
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

    async fn revoke_as(&self, token: &str, id: &str) -> StatusCode {
        let path = format!("/account/share-links/{id}");
        self.send(Method::DELETE, &path, token, None).await.0
    }

    async fn revoke(&self, id: &str) -> StatusCode {
        self.revoke_as(&self.owner(), id).await
    }

    async fn list(&self) -> (StatusCode, Value) {
        self.send(Method::GET, "/account/share-links", &self.owner(), None)
            .await
    }
}

#[tokio::test]
async fn the_page_shows_that_clients_work_and_nothing_private() {
    let s = Share::start("share-page").await;
    let link = s.link(&choices(&ALL, false)).await;

    let (status, text) = s.page(&link.token, Some(MONTH)).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    for word in PRIVATE {
        assert!(!text.contains(word), "{word} leaked: {text}");
    }
    assert!(!text.contains(&s.user), "the owner's id leaked: {text}");
    assert!(!text.contains(&s.client), "an id leaked: {text}");
    assert!(!text.contains(&link.id), "the link's id leaked: {text}");

    let page: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(page["client"], "Acme");
    assert_eq!(page["color"], "#123456");
    assert_eq!(
        page["working_now"],
        json!([{"task": "Acme live", "project": "Website"}])
    );
    let report = &page["report"];
    assert_eq!(report["month"], MONTH);
    assert_eq!(report["first_month"], "2020-02");
    assert_eq!(report["tracked_ms"], 2 * H);
    assert_eq!(report["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(report["tasks"][0]["task"], "Build page");
    assert_eq!(report["tasks"][0]["project"], "Website");
    assert_eq!(report["tasks"][0]["tracked_ms"], 2 * H);
    assert_eq!(
        report["tasks"][0]["issues"],
        json!([
            {"identifier": "ENG-1", "url": "https://linear.app/x/issue/ENG-1"},
            {"identifier": "site#42", "url": "https://github.com/o/site/pull/42"},
            {"identifier": "ENG-2"},
        ])
    );
    assert!(
        !text.contains("javascript:"),
        "a script address reached the page: {text}"
    );
    assert_eq!(
        report["goals"],
        json!([{"label": "Minimum", "minutes": 600}])
    );
}

/// A note of the shared client, and one of its project, hold text the owner
/// wrote for themselves: no page of the link may carry it.
#[tokio::test]
async fn a_share_link_never_holds_a_note() {
    let s = Share::start("share-note").await;
    let ws = s.device.workspace.clone();
    let project: String = sqlx::query_scalar(
        "SELECT id FROM projects WHERE user_id = $1 AND client_id = $2 AND name = 'Website'",
    )
    .bind(&s.user)
    .bind(&s.client)
    .fetch_one(&s.h.pool)
    .await
    .unwrap();
    let note = |op: i64, client: Option<&str>, project: Option<&str>| {
        put(
            op,
            "notes",
            &new_id("note"),
            json!({"workspace_id": ws, "client_id": client, "project_id": project,
                   "type": "normal", "title": "NOTE-CANARY", "body": "NOTE-CANARY-BODY",
                   "body_rev": "r1", "note_date": "2020-03-10", "created_at": T, "updated_at": T}),
        )
    };
    let stored =
        s.h.upload_ok(
            &s.device,
            json!([
                note(40, Some(&s.client), None),
                note(41, None, Some(&project))
            ]),
        )
        .await;
    assert_eq!(stored, vec![applied(), applied()], "the notes are stored");

    let link = s.link(&choices(&ALL, true)).await;
    let (status, listed) = s.list().await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let (status, with_month) = s.page(&link.token, Some(MONTH)).await;
    assert_eq!(status, StatusCode::OK, "{with_month}");
    let (status, without_month) = s.page(&link.token, None).await;
    assert_eq!(status, StatusCode::OK, "{without_month}");
    assert!(with_month.contains("\"Acme\""), "the page is the client's");
    for text in [with_month, without_month, listed.to_string()] {
        assert!(
            !text.contains("NOTE-CANARY"),
            "a note reached the link: {text}"
        );
    }
}

/// A to-do made from a line of a note holds the note's id: it is the
/// account's own link, and no page of a client link may carry it.
#[tokio::test]
async fn a_share_link_never_holds_the_note_a_task_came_from() {
    let s = Share::start("share-note-id").await;
    let task: String =
        sqlx::query_scalar("SELECT id FROM tasks WHERE user_id = $1 AND title = 'Build page'")
            .bind(&s.user)
            .fetch_one(&s.h.pool)
            .await
            .unwrap();
    let stored =
        s.h.upload_ok(
            &s.device,
            json!([patch(
                50,
                "tasks",
                &task,
                json!({"note_id": "NOTE-ID-CANARY"})
            )]),
        )
        .await;
    assert_eq!(stored, vec![applied()], "the note id is stored");
    let kept: Option<String> =
        sqlx::query_scalar("SELECT note_id FROM tasks WHERE user_id = $1 AND id = $2")
            .bind(&s.user)
            .bind(&task)
            .fetch_one(&s.h.pool)
            .await
            .unwrap();
    assert_eq!(
        kept.as_deref(),
        Some("NOTE-ID-CANARY"),
        "the server keeps it"
    );

    let link = s.link(&choices(&ALL, true)).await;
    let (status, listed) = s.list().await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let (status, with_month) = s.page(&link.token, Some(MONTH)).await;
    assert_eq!(status, StatusCode::OK, "{with_month}");
    assert!(with_month.contains("Build page"), "the task is on the page");
    let (status, without_month) = s.page(&link.token, None).await;
    assert_eq!(status, StatusCode::OK, "{without_month}");
    for text in [with_month, without_month, listed.to_string()] {
        assert!(
            !text.contains("note_id") && !text.contains("NOTE-ID-CANARY"),
            "a note id reached the link: {text}"
        );
    }
}

#[tokio::test]
async fn a_working_only_link_sends_no_month() {
    let s = Share::start("share-working").await;
    let link = s.link(&choices(&["working"], true)).await;
    // a month asked for is ignored: this link shows none
    let page = s.page_ok(&link.token, Some("nonsense")).await;
    assert_eq!(
        page["working_now"],
        json!([{"task": "Acme live", "project": "Website"}])
    );
    assert!(page.get("report").is_none(), "{page}");
    assert!(!page.to_string().contains("Build page"), "{page}");
}

#[tokio::test]
async fn a_month_only_link_sends_no_live_work_and_no_goals() {
    let s = Share::start("share-month").await;
    let link = s.link(&choices(&["month"], false)).await;
    let page = s.page_ok(&link.token, Some(MONTH)).await;
    assert!(page.get("working_now").is_none(), "{page}");
    let report = &page["report"];
    assert_eq!(report["tasks"][0]["task"], "Build page");
    for field in ["amount_cents", "currency", "goals"] {
        assert!(report.get(field).is_none(), "{field}: {page}");
    }
    assert!(report["tasks"][0].get("amount_cents").is_none(), "{page}");
}

#[tokio::test]
async fn a_goals_only_link_sends_the_months_time_but_no_tasks_or_amounts() {
    let s = Share::start("share-goals").await;
    // amounts belong to the month section: on their own they show nothing
    let link = s.link(&choices(&["goals"], true)).await;
    let page = s.page_ok(&link.token, Some(MONTH)).await;
    assert!(page.get("working_now").is_none(), "{page}");
    let report = &page["report"];
    assert_eq!(report["tracked_ms"], 2 * H);
    assert_eq!(
        report["goals"],
        json!([{"label": "Minimum", "minutes": 600}])
    );
    for field in ["tasks", "amount_cents", "currency"] {
        assert!(report.get(field).is_none(), "{field}: {page}");
    }
    assert!(!page.to_string().contains("Build page"), "{page}");
}

#[tokio::test]
async fn amounts_appear_only_when_chosen() {
    let s = Share::start("share-amounts").await;
    let link = s.link(&choices(&["month"], true)).await;
    let report = s.page_ok(&link.token, Some(MONTH)).await["report"].clone();
    assert_eq!(report["amount_cents"], 16_000);
    assert_eq!(report["currency"], "EUR");
    assert_eq!(report["tasks"][0]["amount_cents"], 16_000);
    assert!(
        !report.to_string().contains("8000"),
        "the rate leaked: {report}"
    );
}

#[tokio::test]
async fn a_link_shows_only_months_from_its_start() {
    let s = Share::start("share-months").await;
    let link = s.link(&choices(&["month"], false)).await;

    let april = s.page_ok(&link.token, Some("2020-04")).await;
    assert_eq!(april["report"]["tracked_ms"], H);
    let february = s.page_ok(&link.token, Some("2020-02")).await;
    assert_eq!(february["report"]["tracked_ms"], 0);
    assert_eq!(february["report"]["tasks"], json!([]));

    for month in ["2020-01", "2999-01", "nonsense"] {
        let (status, text) = s.page(&link.token, Some(month)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{month}: {text}");
    }
}

#[tokio::test]
async fn changing_a_link_keeps_its_token_and_revoking_ends_it() {
    let s = Share::start("share-revoke").await;
    let link = s.link(&choices(&["working"], false)).await;
    let mut changed = choices(&["month", "goals"], true);
    changed["label"] = json!("  Accounting  ");
    assert_eq!(s.change(&link.id, &changed).await, link.token, "same link");
    let page = s.page_ok(&link.token, Some(MONTH)).await;
    assert!(page.get("working_now").is_none(), "{page}");
    assert_eq!(page["report"]["amount_cents"], 16_000);

    let (status, list) = s.list().await;
    assert_eq!(status, StatusCode::OK);
    let links = list["links"].as_array().unwrap();
    assert_eq!(links.len(), 1, "{list}");
    assert_eq!(links[0]["id"], link.id.as_str());
    assert_eq!(links[0]["client_id"], s.client.as_str());
    assert_eq!(links[0]["label"], "Accounting", "trimmed");
    assert_eq!(links[0]["sections"], json!(["month", "goals"]));
    assert_eq!(links[0]["show_amounts"], true);
    assert_eq!(
        links[0]["url"],
        format!("{WEB_APP}/share#{}", link.token),
        "the owner can copy it again"
    );

    assert_eq!(s.revoke(&link.id).await, StatusCode::NO_CONTENT);
    assert_eq!(s.page(&link.token, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(s.revoke(&link.id).await, StatusCode::NOT_FOUND);
    let (status, _) = s.change_as(&s.owner(), &link.id, &changed).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_client_has_several_links_and_turning_one_off_keeps_the_others() {
    let s = Share::start("share-several").await;
    let live = s.link(&choices(&["working"], false)).await;
    let month = s.link(&choices(&["month"], false)).await;
    assert_ne!(live.token, month.token);
    assert!(s.page_ok(&live.token, None).await.get("report").is_none());
    assert!(s.page_ok(&month.token, None).await.get("report").is_some());

    assert_eq!(s.revoke(&live.id).await, StatusCode::NO_CONTENT);
    assert_eq!(s.page(&live.token, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(s.page(&month.token, None).await.0, StatusCode::OK);
    let (_, list) = s.list().await;
    assert_eq!(list["links"].as_array().unwrap().len(), 1, "{list}");
}

#[tokio::test]
async fn a_client_has_at_most_ten_links() {
    let s = Share::start("share-full").await;
    for _ in 0..MAX_PER_CLIENT {
        s.link(&choices(&["working"], false)).await;
    }
    let (status, answer) = s
        .create_as(&s.owner(), &s.client, &choices(&["working"], false))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    // the limit is per client
    let (status, answer) = s
        .create_as(&s.owner(), &s.other_client, &choices(&["working"], false))
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
}

#[tokio::test]
async fn only_a_links_own_token_opens_the_page() {
    let s = Share::start("share-tokens").await;
    let link = s.link(&choices(&ALL, false)).await;
    let api_key = sync_api::api_keys::create(&s.h.pool, &s.user, "test", None, false)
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
    for path in ["/account/share-links", "/account/api-keys"] {
        let (status, _) = s.send(Method::GET, path, &link.token, None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
    }
}

#[tokio::test]
async fn the_answer_is_neither_cached_nor_indexed() {
    let s = Share::start("share-headers").await;
    let link = s.link(&choices(&ALL, false)).await;
    let wrong = format!("kns_{}", "a".repeat(40));
    // refusals too
    for (token, path, status) in [
        (link.token.as_str(), "/share", StatusCode::OK),
        (wrong.as_str(), "/share", StatusCode::NOT_FOUND),
        (
            link.token.as_str(),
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
    let revoked = s.link(&choices(&ALL, false)).await;
    assert_eq!(s.revoke(&revoked.id).await, StatusCode::NO_CONTENT);
    let wrong = format!("kns_{}", "a".repeat(40));
    let unknown = s.page(&wrong, None).await;
    assert_eq!(unknown.0, StatusCode::NOT_FOUND);
    assert_eq!(s.page(&revoked.token, None).await, unknown);
    assert_eq!(s.page("not-a-token", None).await, unknown);
}

#[tokio::test]
async fn an_address_guessing_past_its_limit_is_refused_even_a_right_token() {
    let s = Share::start("share-limit").await;
    let link = s.link(&choices(&ALL, false)).await;
    // a working link is not counted against the address (kept under the
    // global per-address limit, which would answer 429 on its own)
    for _ in 0..10 {
        assert_eq!(s.page(&link.token, None).await.0, StatusCode::OK);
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
    let (status, text) = s.page(&link.token, None).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{text}");
    assert!(text.contains("slow down"), "{text}");
}

#[tokio::test]
async fn a_deleted_clients_links_stop_working() {
    let s = Share::start("share-deleted").await;
    let first = s.link(&choices(&ALL, false)).await;
    let second = s.link(&choices(&["working"], false)).await;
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
    for link in [&first, &second] {
        assert_eq!(s.page(&link.token, None).await.0, StatusCode::NOT_FOUND);
    }
    let (_, list) = s.list().await;
    assert_eq!(list["links"], json!([]));
    assert_eq!(links_of(&s).await, 0, "the links are gone, not only hidden");
}

#[tokio::test]
async fn deleting_a_workspace_deletes_its_clients_links() {
    let s = Share::start("share-workspace").await;
    let link = s.link(&choices(&ALL, false)).await;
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
    assert_eq!(s.page(&link.token, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(links_of(&s).await, 0);
}

#[tokio::test]
async fn deleting_another_client_keeps_this_link() {
    let s = Share::start("share-other-deleted").await;
    let link = s.link(&choices(&ALL, false)).await;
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
    assert_eq!(s.page(&link.token, None).await.0, StatusCode::OK);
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
    let link = s.link(&choices(&ALL, false)).await;
    set_capabilities(&s.h.pool, &s.user, free()).await;

    assert_eq!(s.page(&link.token, None).await.0, StatusCode::NOT_FOUND);
    let body = choices(&ALL, false);
    let (status, _) = s.create_as(&s.owner(), &s.other_client, &body).await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);
    let (status, _) = s.change_as(&s.owner(), &link.id, &body).await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(s.list().await.0, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(s.revoke(&link.id).await, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn nobody_touches_another_accounts_client_or_link() {
    let s = Share::start("share-owner").await;
    let link = s.link(&choices(&ALL, false)).await;
    let stranger = s.h.mock.token(&unique_user_id("stranger"), AUDIENCE, 300);
    let body = choices(&ALL, true);

    let (status, _) = s.create_as(&stranger, &s.client, &body).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = s.change_as(&stranger, &link.id, &body).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        s.revoke_as(&stranger, &link.id).await,
        StatusCode::NOT_FOUND
    );
    // the owner's link is as it was
    let page = s.page_ok(&link.token, Some(MONTH)).await;
    assert!(page["report"].get("amount_cents").is_none(), "{page}");

    let (status, _) = s
        .create_as(&s.owner(), "no-such-client", &choices(&ALL, false))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn bad_choices_are_refused() {
    let s = Share::start("share-bad").await;
    let token = s.owner();
    let good = choices(&ALL, false);
    let with = |name: &str, value: Value| {
        let mut body = good.clone();
        body[name] = value;
        body
    };
    let mut without_label = good.clone();
    without_label.as_object_mut().unwrap().remove("label");
    for body in [
        with("show_amounts", json!("yes")),
        with("start_month", json!("February")),
        with("start_month", json!("2999-01")),
        with("timezone", json!("Mars/Base")),
        with("label", json!("   ")),
        with("label", json!("x".repeat(81))),
        without_label,
        with("sections", json!([])),
        with("sections", json!(["working", "calendar"])),
        with("sections", json!("working")),
        json!({"show_amounts": false}),
    ] {
        let (status, answer) = s.create_as(&token, &s.client, &body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {answer}");
    }
    let (status, answer) = s
        .send(Method::POST, "/account/share-links", &token, Some(&good))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "no client: {answer}");
    assert_eq!(links_of(&s).await, 0);
}

#[tokio::test]
async fn a_label_of_eighty_characters_is_kept() {
    let s = Share::start("share-long-label").await;
    let mut body = choices(&ALL, false);
    body["label"] = json!("ä".repeat(80));
    let (status, row) = s.create_as(&s.owner(), &s.client, &body).await;
    assert_eq!(status, StatusCode::OK, "{row}");
    assert_eq!(row["label"], "ä".repeat(80));
}

#[tokio::test]
async fn deleting_all_data_deletes_the_links() {
    let s = Share::start("share-wipe").await;
    let link = s.link(&choices(&ALL, false)).await;
    let response =
        s.h.client
            .delete(s.url("/sync/data"))
            .bearer_auth(s.owner())
            .json(&json!({ "confirm": CONFIRM }))
            .send()
            .await
            .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(s.page(&link.token, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(links_of(&s).await, 0);
}

#[tokio::test]
async fn a_server_without_the_setup_makes_no_links() {
    for (secret, cors) in [(false, true), (true, false)] {
        let h = harness(secret, cors).await;
        let user = unique_user_id("share-setup");
        let device = h.device(&user, "desk");
        let response = h
            .client
            .post(format!("http://{}/account/share-links", h.addr))
            .bearer_auth(&device.token)
            .json(&for_client(&choices(&ALL, false), "some-client"))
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
async fn a_sealed_token_opens_only_in_its_own_link() {
    let s = Share::start("share-seal-swap").await;
    let first = s.link(&choices(&ALL, false)).await;
    let second = s.link(&choices(&["working"], false)).await;
    // two links of the same client trade their sealed tokens
    sqlx::query(
        "UPDATE share_links a SET token_nonce = b.token_nonce, token_sealed = b.token_sealed
         FROM share_links b WHERE a.id IN ($1, $2) AND b.id IN ($1, $2) AND a.id <> b.id",
    )
    .bind(&first.id)
    .bind(&second.id)
    .execute(&s.h.pool)
    .await
    .unwrap();
    let (_, list) = s.list().await;
    let links = list["links"].as_array().unwrap();
    assert_eq!(links.len(), 2, "{list}");
    for link in links {
        assert_eq!(link["url"], Value::Null, "{list}");
    }
}

#[tokio::test]
async fn a_link_whose_seal_no_longer_opens_is_listed_without_an_address() {
    let s = Share::start("share-seal").await;
    let link = s.link(&choices(&ALL, false)).await;
    sqlx::query("UPDATE share_links SET token_sealed = '\\x00' WHERE user_id = $1")
        .bind(&s.user)
        .execute(&s.h.pool)
        .await
        .unwrap();
    let (_, list) = s.list().await;
    assert_eq!(list["links"][0]["url"], Value::Null, "{list}");
    // the token itself still works: the hash answers requests
    assert_eq!(s.page(&link.token, None).await.0, StatusCode::OK);
}
