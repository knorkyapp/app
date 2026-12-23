//! Project share links: the owner makes a link for a named guest, and the
//! guest sees the project's to-dos, adds new ones and ticks them done without
//! an account. Every task is the owner's, and the guest's name lands in the
//! project's "Author" task field.

mod common;

use common::upload::{applied, delete, new_id, patch, put, Device, Harness};
use common::{free, set_capabilities, test_config, unique_user_id, MockIssuer, AUDIENCE};
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};
use sync_api::project_share_links::MAX_PER_PROJECT;
use sync_api::sealed::generate_secret_base64;

const T: &str = "2020-01-01T08:00:00.000Z";
const WEB_APP: &str = "https://app.example.test";
const LINKS: &str = "/account/project-share-links";

struct Guest {
    h: Harness,
    user: String,
    device: Device,
    project: String,
    other_project: String,
    todo: String,
    timed: String,
    sub: String,
    /// A to-do under the timed task: hidden with it.
    hidden: String,
    other_todo: String,
}

/// A link made: its id and its token.
struct Link {
    id: String,
    token: String,
}

fn token_of(row: &Value) -> String {
    let url = row["url"].as_str().expect("a link's address");
    let (page, token) = url.split_once('#').expect("the token follows the #");
    assert_eq!(page, format!("{WEB_APP}/share"));
    assert!(token.starts_with("knp_"), "{token}");
    token.to_string()
}

fn task(op: i64, id: &str, project: &str, title: &str, kind: &str) -> Value {
    put(
        op,
        "tasks",
        id,
        json!({"project_id": project, "title": title, "task_type": kind, "notes": "SECRET-NOTE",
               "created_at": T, "updated_at": T}),
    )
}

impl Guest {
    /// One project with a to-do, a timed task, a sub-to-do of the to-do and
    /// a to-do under the timed task, and another project with a to-do of its
    /// own.
    async fn start(label: &str) -> Guest {
        let mock = MockIssuer::start().await;
        let mut config = test_config(mock.base_url(), AUDIENCE, None);
        config.integration_key_secret = Some(generate_secret_base64());
        config.cors_allowed_origins = vec![WEB_APP.to_string()];
        let h = Harness::from_parts(mock, config).await;
        let user = unique_user_id(label);
        let device = h.device(&user, "desk");
        let ws = device.workspace.clone();
        let (project, other_project) = (new_id("project"), new_id("project"));
        let hidden = new_id("task");
        let (todo, timed, sub, other_todo) = (
            new_id("task"),
            new_id("task"),
            new_id("task"),
            new_id("task"),
        );
        h.upload_ok(
            &device,
            json!([
                put(1, "projects", &project, json!({"workspace_id": ws, "name": "Garden", "color": "#2a9d8f", "created_at": T, "updated_at": T})),
                put(2, "projects", &other_project, json!({"workspace_id": ws, "name": "Private", "color": "#000", "created_at": T, "updated_at": T})),
                task(3, &todo, &project, "Buy soil", "todo"),
                task(4, &timed, &project, "Billable design", "timed"),
                put(5, "tasks", &sub, json!({"project_id": project, "parent_id": todo, "title": "Sub step", "task_type": "todo", "created_at": T, "updated_at": T})),
                task(6, &other_todo, &other_project, "Other secret", "todo"),
                put(7, "tasks", &hidden, json!({"project_id": project, "parent_id": timed, "title": "Under timed", "task_type": "todo", "created_at": T, "updated_at": T})),
            ]),
        )
        .await;
        Guest {
            h,
            user,
            device,
            project,
            other_project,
            todo,
            timed,
            sub,
            hidden,
            other_todo,
        }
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
        let url = format!("http://{}{path}", self.h.addr);
        let mut request = self.h.client.request(method, url).bearer_auth(token);
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    async fn create_as(&self, token: &str, project: &str, guest: &str) -> (StatusCode, Value) {
        let body = json!({"project_id": project, "guest_name": guest, "field_label": "Author"});
        self.send(Method::POST, LINKS, token, Some(&body)).await
    }

    async fn link(&self, guest: &str) -> Link {
        let (status, row) = self.create_as(&self.owner(), &self.project, guest).await;
        assert_eq!(status, StatusCode::OK, "{row}");
        assert_eq!(row["guest_name"], guest);
        Link {
            id: row["id"].as_str().expect("an id").to_string(),
            token: token_of(&row),
        }
    }

    async fn page(&self, token: &str) -> (StatusCode, Value) {
        self.send(Method::GET, "/share/project", token, None).await
    }

    async fn add(&self, token: &str, title: &str) -> (StatusCode, Value) {
        let body = json!({ "title": title });
        self.send(Method::POST, "/share/project/tasks", token, Some(&body))
            .await
    }

    async fn details(&self, token: &str, task: &str) -> (StatusCode, Value) {
        let path = format!("/share/project/tasks/{task}");
        self.send(Method::GET, &path, token, None).await
    }

    async fn tick(&self, token: &str, task: &str, done: bool) -> StatusCode {
        let path = format!("/share/project/tasks/{task}/done");
        let body = json!({ "done": done });
        self.send(Method::PUT, &path, token, Some(&body)).await.0
    }

    async fn rename(&self, token: &str, task: &str, title: &str) -> StatusCode {
        let path = format!("/share/project/tasks/{task}/title");
        let body = json!({ "title": title });
        self.send(Method::PUT, &path, token, Some(&body)).await.0
    }

    /// The project's live task fields.
    async fn fields(&self) -> Vec<Value> {
        sqlx::query_scalar(
            "SELECT to_jsonb(f) FROM task_fields f
             WHERE user_id = $1 AND project_id = $2 AND deleted_at IS NULL",
        )
        .bind(&self.user)
        .bind(&self.project)
        .fetch_all(&self.h.pool)
        .await
        .unwrap()
    }
}

#[tokio::test]
async fn the_page_shows_the_projects_top_level_todos_and_nothing_else() {
    let g = Guest::start("guest-page").await;
    let link = g.link("Anna").await;

    let (status, page) = g.page(&link.token).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["project"], "Garden");
    assert_eq!(page["color"], "#2a9d8f");
    assert_eq!(page["guest"], "Anna");
    assert_eq!(page["guests"], json!(["Anna"]));
    // the to-do and the sub-to-do under it, which says where it hangs
    let mut tasks = page["tasks"].as_array().unwrap().clone();
    tasks.sort_by_key(|t| t["title"].as_str().unwrap_or_default().to_string());
    assert_eq!(
        tasks,
        vec![
            json!({"id": g.todo, "title": "Buy soil", "done": false, "due_date": null, "parent_id": null}),
            json!({"id": g.sub, "title": "Sub step", "done": false, "due_date": null, "parent_id": g.todo}),
        ]
    );
    let text = page.to_string();
    for word in [
        "Billable design",
        "Under timed",
        "Other secret",
        "SECRET-NOTE",
        &g.user,
        &link.id,
    ] {
        assert!(!text.contains(word), "{word} leaked: {text}");
    }
}

/// A note of the shared project holds text the owner wrote for themselves:
/// neither the page, a to-do's details nor the owner's list of links may
/// carry it.
#[tokio::test]
async fn a_share_link_never_holds_a_note() {
    let g = Guest::start("guest-note").await;
    let ws = g.device.workspace.clone();
    let stored =
        g.h.upload_ok(
            &g.device,
            json!([put(
                30,
                "notes",
                &new_id("note"),
                json!({"workspace_id": ws, "project_id": g.project,
                   "type": "normal", "title": "NOTE-CANARY", "body": "NOTE-CANARY-BODY",
                   "body_rev": "r1", "note_date": "2020-03-10", "created_at": T, "updated_at": T}),
            )]),
        )
        .await;
    assert_eq!(stored, vec![applied()], "the note is stored");
    let link = g.link("Anna").await;

    let (status, page) = g.page(&link.token).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["project"], "Garden");
    let (status, details) = g.details(&link.token, &g.todo).await;
    assert_eq!(status, StatusCode::OK, "{details}");
    let (status, listed) = g.send(Method::GET, LINKS, &g.owner(), None).await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let (status, added) = g.add(&link.token, "A new to-do").await;
    assert_eq!(status, StatusCode::OK, "{added}");
    for text in [page, details, listed, added] {
        assert!(
            !text.to_string().contains("NOTE-CANARY"),
            "a note reached the link: {text}"
        );
    }
}

/// A to-do made from a line of a note holds the note's id: it is the
/// account's own link, and neither the page, a to-do's details nor a to-do
/// the guest adds may carry it.
#[tokio::test]
async fn a_share_link_never_holds_the_note_a_task_came_from() {
    let g = Guest::start("guest-note-id").await;
    let stored =
        g.h.upload_ok(
            &g.device,
            json!([patch(
                31,
                "tasks",
                &g.todo,
                json!({"note_id": "NOTE-ID-CANARY"})
            )]),
        )
        .await;
    assert_eq!(stored, vec![applied()], "the note id is stored");
    let kept = g.h.row("tasks", &g.todo).await.unwrap();
    assert_eq!(kept["note_id"], "NOTE-ID-CANARY", "the server keeps it");
    let link = g.link("Anna").await;

    let (status, page) = g.page(&link.token).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["tasks"][0]["title"], "Buy soil", "the task is listed");
    let (status, details) = g.details(&link.token, &g.todo).await;
    assert_eq!(status, StatusCode::OK, "{details}");
    let (status, listed) = g.send(Method::GET, LINKS, &g.owner(), None).await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let (status, added) = g.add(&link.token, "A new to-do").await;
    assert_eq!(status, StatusCode::OK, "{added}");
    for text in [page, details, listed, added] {
        let text = text.to_string();
        assert!(
            !text.contains("note_id") && !text.contains("NOTE-ID-CANARY"),
            "a note id reached the link: {text}"
        );
    }
}

#[tokio::test]
async fn the_page_names_everyone_the_projects_links_are_for() {
    let g = Guest::start("guest-people").await;
    let anna = g.link("Anna").await;
    let ben = g.link("Ben").await;
    let (status, row) = g.create_as(&g.owner(), &g.other_project, "Cleo").await;
    assert_eq!(status, StatusCode::OK, "{row}");

    let (_, page) = g.page(&ben.token).await;
    // this project's guests only, oldest link first; another project's stays out
    assert_eq!(page["guest"], "Ben");
    assert_eq!(page["guests"], json!(["Anna", "Ben"]));

    // a revoked link's guest is no longer invited
    let path = format!("{LINKS}/{}", anna.id);
    let (status, _) = g.send(Method::DELETE, &path, &g.owner(), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, page) = g.page(&ben.token).await;
    assert_eq!(page["guests"], json!(["Ben"]));
}

#[tokio::test]
async fn the_page_lists_to_dos_in_the_projects_order_done_ones_in_their_place() {
    let g = Guest::start("guest-order").await;
    let (head, under, after) = (new_id("task"), new_id("task"), new_id("task"));
    let todo = |op, id: &str, parent: Option<&str>, title: &str, done: bool, order: i64| {
        put(
            op,
            "tasks",
            id,
            json!({"project_id": g.project, "parent_id": parent, "title": title, "task_type": "todo",
                   "done": i64::from(done), "sort_order": order, "created_at": T, "updated_at": T}),
        )
    };
    g.h.upload_ok(
        &g.device,
        json!([
            todo(20, &head, None, "Done head", true, -2),
            todo(21, &under, Some(&head), "Under it", false, -1),
            todo(22, &after, None, "After", false, 10),
        ]),
    )
    .await;
    let link = g.link("Anna").await;

    let (status, page) = g.page(&link.token).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    let titles: Vec<&str> = page["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|t| t["title"].as_str())
        .filter(|t| ["Done head", "Under it", "After"].contains(t))
        .collect();
    // the done head first, as the project orders it, not after the open ones
    assert_eq!(titles, ["Done head", "Under it", "After"]);
}

#[tokio::test]
async fn the_first_link_makes_the_guest_field_and_later_links_share_it() {
    let g = Guest::start("guest-field").await;
    g.link("Anna").await;
    g.link("Ben").await;
    let fields = g.fields().await;
    assert_eq!(fields.len(), 1, "{fields:?}");
    assert_eq!(fields[0]["label"], "Author");
    assert_eq!(fields[0]["type"], "text");
    assert_eq!(fields[0]["client_id"], Value::Null);
    // written through the apps' write path, so it syncs and says who made it
    let id = fields[0]["id"].as_str().unwrap();
    assert_eq!(
        g.h.log("task_fields", id).await[0]["device_id"],
        "guest-link"
    );

    let (status, list) = g.send(Method::GET, LINKS, &g.owner(), None).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let names: Vec<&str> = list["links"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["guest_name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Anna", "Ben"]);
}

#[tokio::test]
async fn a_guest_adds_a_todo_that_is_the_owners_and_carries_the_guests_name() {
    let g = Guest::start("guest-add").await;
    let link = g.link("Anna").await;
    let (status, answer) = g.add(&link.token, "  Water the roses ").await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let id = answer["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(answer["task"]["title"], "Water the roses");

    let task = g.h.row("tasks", &id).await.expect("the task");
    assert_eq!(task["user_id"], g.user);
    assert_eq!(task["project_id"], g.project);
    assert_eq!(task["task_type"], "todo");
    assert_eq!(g.h.log("tasks", &id).await[0]["device_id"], "guest-link");

    let field = g.fields().await[0]["id"].as_str().unwrap().to_string();
    let value = g.h.row("task_field_values", &format!("{id}:{field}")).await;
    assert_eq!(value.expect("the guest's name")["value"], "\"Anna\"");

    let (_, page) = g.page(&link.token).await;
    assert_eq!(page["tasks"][0]["title"], "Water the roses");
    assert_eq!(g.add(&link.token, "   ").await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_todo_is_still_added_once_the_owner_deleted_the_guest_field() {
    let g = Guest::start("guest-no-field").await;
    let link = g.link("Anna").await;
    let field = g.fields().await[0]["id"].as_str().unwrap().to_string();
    g.h.upload_ok(&g.device, json!([delete(1, "task_fields", &field)]))
        .await;
    let (status, answer) = g.add(&link.token, "Rake leaves").await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let id = answer["task"]["id"].as_str().unwrap();
    assert!(g
        .h
        .row("task_field_values", &format!("{id}:{field}"))
        .await
        .is_none());
}

#[tokio::test]
async fn an_older_link_signs_into_the_field_a_newer_link_made() {
    let g = Guest::start("guest-new-field").await;
    let old = g.link("Anna").await;
    let first = g.fields().await[0]["id"].as_str().unwrap().to_string();
    g.h.upload_ok(&g.device, json!([delete(1, "task_fields", &first)]))
        .await;
    g.link("Ben").await;
    let fields = g.fields().await;
    assert_eq!(fields.len(), 1, "{fields:?}");
    let second = fields[0]["id"].as_str().unwrap().to_string();
    assert_ne!(first, second);

    let (_, answer) = g.add(&old.token, "Prune").await;
    let id = answer["task"]["id"].as_str().unwrap();
    let value =
        g.h.row("task_field_values", &format!("{id}:{second}"))
            .await;
    assert_eq!(value.expect("Anna's name")["value"], "\"Anna\"");
}

#[tokio::test]
async fn a_guest_opens_a_listed_todo_with_its_description_and_dates_only() {
    let g = Guest::start("guest-details").await;
    let link = g.link("Anna").await;
    g.h.upload_ok(
        &g.device,
        json!([patch(
            1,
            "tasks",
            &g.todo,
            json!({"due_date": "2020-02-03"})
        )]),
    )
    .await;

    let (status, body) = g.details(&link.token, &g.todo).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["task"],
        json!({
            "id": g.todo,
            "title": "Buy soil",
            "done": false,
            "notes": "SECRET-NOTE",
            "due_date": "2020-02-03",
            "created_at": T,
            "completed_at": null,
        })
    );
    for word in [&g.user, &link.id] {
        assert!(!body.to_string().contains(word.as_str()), "{word} leaked");
    }
    // the list carries the due date too, for the card
    let (_, page) = g.page(&link.token).await;
    assert_eq!(page["tasks"][0]["due_date"], "2020-02-03");

    // ticked done, it says since when
    assert_eq!(g.tick(&link.token, &g.todo, true).await, StatusCode::OK);
    let (_, body) = g.details(&link.token, &g.todo).await;
    let stored = g.h.row("tasks", &g.todo).await.unwrap();
    assert_eq!(body["task"]["done"], true);
    assert_eq!(body["task"]["completed_at"], stored["updated_at"]);

    // a listed sub-to-do opens too
    let (status, body) = g.details(&link.token, &g.sub).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["task"]["title"], "Sub step");

    // only what the list shows: no timed task, to-do under one, other
    // project's to-do, or made-up id
    for task in [&g.timed, &g.hidden, &g.other_todo, &new_id("nothing")] {
        let (status, body) = g.details(&link.token, task).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{task}: {body}");
        assert!(!body.to_string().contains("SECRET-NOTE"), "{task}");
    }

    // a link that stopped working shows no details either
    g.h.upload_ok(
        &g.device,
        json!([patch(2, "projects", &g.project, json!({"archived": 1}))]),
    )
    .await;
    assert_eq!(
        g.details(&link.token, &g.todo).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn a_guest_ticks_the_projects_todos_and_nothing_else() {
    let g = Guest::start("guest-tick").await;
    let link = g.link("Anna").await;
    assert_eq!(g.tick(&link.token, &g.todo, true).await, StatusCode::OK);
    assert_eq!(g.h.row("tasks", &g.todo).await.unwrap()["done"], 1);
    assert_eq!(g.tick(&link.token, &g.todo, false).await, StatusCode::OK);
    assert_eq!(g.h.row("tasks", &g.todo).await.unwrap()["done"], 0);
    assert_eq!(g.tick(&link.token, &g.sub, true).await, StatusCode::OK);
    assert_eq!(g.h.row("tasks", &g.sub).await.unwrap()["done"], 1);

    // a to-do the list does not show cannot be ticked by its id either
    for task in [&g.timed, &g.hidden, &g.other_todo, &new_id("nothing")] {
        assert_eq!(
            g.tick(&link.token, task, true).await,
            StatusCode::NOT_FOUND,
            "{task}"
        );
        if let Some(row) = g.h.row("tasks", task).await {
            assert_eq!(row["done"], 0, "{task}");
        }
    }
}

#[tokio::test]
async fn a_guest_renames_the_projects_todos_and_nothing_else() {
    let g = Guest::start("guest-rename").await;
    let link = g.link("Anna").await;
    assert_eq!(
        g.rename(&link.token, &g.todo, "  Buy compost ").await,
        StatusCode::OK
    );
    let task = g.h.row("tasks", &g.todo).await.unwrap();
    assert_eq!(task["title"], "Buy compost");
    assert_eq!(
        g.h.log("tasks", &g.todo).await.last().unwrap()["device_id"],
        "guest-link"
    );

    assert_eq!(
        g.rename(&link.token, &g.todo, "   ").await,
        StatusCode::BAD_REQUEST
    );
    for task in [&g.timed, &g.hidden, &g.other_todo, &new_id("nothing")] {
        assert_eq!(
            g.rename(&link.token, task, "Taken over").await,
            StatusCode::NOT_FOUND,
            "{task}"
        );
        if let Some(row) = g.h.row("tasks", task).await {
            assert_ne!(row["title"], "Taken over", "{task}");
        }
    }
}

#[tokio::test]
async fn a_link_that_does_not_work_answers_404_whatever_the_reason() {
    let g = Guest::start("guest-gone").await;
    let revoked = g.link("Anna").await;
    let (status, _) = g
        .send(
            Method::DELETE,
            &format!("{LINKS}/{}", revoked.id),
            &g.owner(),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(g.page(&revoked.token).await.0, StatusCode::NOT_FOUND);
    assert_eq!(g.add(&revoked.token, "x").await.0, StatusCode::NOT_FOUND);

    // archived: the page and its writes stop, the link stays for later
    let archived = g.link("Ben").await;
    g.h.upload_ok(
        &g.device,
        json!([patch(1, "projects", &g.project, json!({"archived": 1}))]),
    )
    .await;
    assert_eq!(g.page(&archived.token).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        g.tick(&archived.token, &g.todo, true).await,
        StatusCode::NOT_FOUND
    );
    g.h.upload_ok(
        &g.device,
        json!([patch(2, "projects", &g.project, json!({"archived": 0}))]),
    )
    .await;
    assert_eq!(g.page(&archived.token).await.0, StatusCode::OK);

    // deleted, as the app does it: the link goes with the project
    let gone = "2099-01-01T08:00:00.000Z";
    g.h.upload_ok(
        &g.device,
        json!([patch(
            3,
            "projects",
            &g.project,
            json!({"deleted_at": gone, "updated_at": gone})
        )]),
    )
    .await;
    assert_eq!(g.page(&archived.token).await.0, StatusCode::NOT_FOUND);
    let (_, list) = g.send(Method::GET, LINKS, &g.owner(), None).await;
    assert_eq!(list["links"], json!([]));
    let left: i64 =
        sqlx::query_scalar("SELECT count(*) FROM project_share_links WHERE user_id = $1")
            .bind(&g.user)
            .fetch_one(&g.h.pool)
            .await
            .unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
async fn a_client_links_token_opens_no_project_and_the_reverse() {
    let g = Guest::start("guest-kinds").await;
    let link = g.link("Anna").await;
    assert_eq!(
        g.send(Method::GET, "/share", &link.token, None).await.0,
        StatusCode::NOT_FOUND
    );
    let client_token = format!("kns_{}", "a".repeat(40));
    assert_eq!(g.page(&client_token).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_plan_without_the_feature_stops_the_link_and_can_still_revoke() {
    let g = Guest::start("guest-plan").await;
    let link = g.link("Anna").await;
    set_capabilities(&g.h.pool, &g.user, free()).await;
    assert_eq!(g.page(&link.token).await.0, StatusCode::NOT_FOUND);
    assert_eq!(g.add(&link.token, "x").await.0, StatusCode::NOT_FOUND);
    let (status, _) = g.create_as(&g.owner(), &g.project, "Ben").await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);
    let path = format!("{LINKS}/{}", link.id);
    assert_eq!(
        g.send(Method::DELETE, &path, &g.owner(), None).await.0,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn the_owner_cannot_link_anothers_project_or_too_many_or_a_blank_guest() {
    let g = Guest::start("guest-limits").await;
    let stranger = g.h.mock.token(&unique_user_id("stranger"), AUDIENCE, 300);
    assert_eq!(
        g.create_as(&stranger, &g.project, "Anna").await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        g.create_as(&g.owner(), &new_id("gone"), "Anna").await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        g.create_as(&g.owner(), &g.project, "  ").await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        g.create_as(&g.owner(), &g.project, &"x".repeat(81)).await.0,
        StatusCode::BAD_REQUEST
    );
    for n in 0..MAX_PER_PROJECT {
        g.link(&format!("Guest {n}")).await;
    }
    assert_eq!(
        g.create_as(&g.owner(), &g.project, "One more").await.0,
        StatusCode::CONFLICT
    );
    // another project has its own count
    assert_eq!(
        g.create_as(&g.owner(), &g.other_project, "Anna").await.0,
        StatusCode::OK
    );
}
