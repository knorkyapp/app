//! The catalog tools: a task's details and notes, tags, clients and
//! projects. Their writes are the rows the app writes, through the upload
//! path as the assistant pseudo-device.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, patch, put};
use serde_json::json;

#[tokio::test]
async fn set_task_notes_replaces_and_clears_the_notes() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-notes");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let set = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": c.open, "notes": "Send it by Friday."}),
        )
        .await;
    assert!(!set.is_error, "{}", set.text);
    assert_eq!(set.json["task"]["notes"], "Send it by Friday.");
    assert_eq!(set.json["task"]["title"], "Write invoice");
    let row = h.inner.row("tasks", &c.open).await.unwrap();
    assert_eq!(row["notes"], "Send it by Friday.");
    let log = h.inner.log("tasks", &c.open).await;
    assert_eq!(log.last().unwrap()["device_id"], "ai-assistant");

    let read = h.call(&token, "get_task", json!({"task_id": c.open})).await;
    assert!(!read.is_error, "{}", read.text);
    assert_eq!(read.json["task"]["id"], c.open);
    assert_eq!(read.json["task"]["notes"], "Send it by Friday.");
    assert_eq!(read.json["task"]["project"], "Website");
    assert!(read.json["task"]["tracked_hm"].is_string(), "{}", read.json);

    let cleared = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": c.open, "notes": ""}),
        )
        .await;
    assert!(!cleared.is_error, "{}", cleared.text);
    assert_eq!(h.inner.row("tasks", &c.open).await.unwrap()["notes"], "");
}

#[tokio::test]
async fn set_task_notes_refuses_too_long_notes_and_others_tasks() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-notes-a"), unique_user_id("mcp-notes-b"));
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let token = h.token(&a);

    let long = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": mine.open, "notes": "x".repeat(10_001)}),
        )
        .await;
    assert!(long.is_error);
    assert_eq!(long.text, "The notes must be at most 10000 characters.");

    let other = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": theirs.open, "notes": "mine"}),
        )
        .await;
    assert!(other.is_error);
    assert_eq!(other.text, "No task with that id in your account.");
    assert_eq!(
        h.inner.row("tasks", &theirs.open).await.unwrap()["notes"],
        ""
    );
}

#[tokio::test]
async fn get_task_refuses_a_missing_or_deleted_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-get-task");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    for id in [new_id("task"), c.in_gone.clone()] {
        let answer = h.call(&token, "get_task", json!({"task_id": id})).await;
        assert!(answer.is_error, "{id}");
        assert_eq!(answer.text, "No task with that id in your account.");
    }
}

#[tokio::test]
async fn a_tag_is_created_once_per_name_in_its_workspace() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-tags");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let workspaces = h.call(&token, "list_workspaces", json!({})).await;
    assert!(!workspaces.is_error, "{}", workspaces.text);
    assert_eq!(workspaces.json[0]["id"], c.device.workspace);

    let made = h
        .call(&token, "create_tag", json!({"name": " Urgent "}))
        .await;
    assert!(!made.is_error, "{}", made.text);
    let tag = &made.json["tag"];
    assert_eq!(tag["name"], "Urgent");
    assert_eq!(tag["color"], "#3257e8");
    assert_eq!(tag["workspace_id"], c.device.workspace);
    let row = h
        .inner
        .row("tags", tag["id"].as_str().unwrap())
        .await
        .unwrap();
    assert_eq!(row["name"], "Urgent");
    assert_eq!(row["archived"], 0);

    let again = h
        .call(
            &token,
            "create_tag",
            json!({"name": "urgent", "color": "#d23b3b"}),
        )
        .await;
    assert!(again.is_error);
    assert_eq!(
        again.text,
        "A tag named \"urgent\" already exists in that workspace (it may be archived)."
    );
    let bad = h
        .call(&token, "create_tag", json!({"name": "Red", "color": "red"}))
        .await;
    assert!(bad.is_error);
    assert_eq!(bad.text, "color must be a #rrggbb hex value, e.g. #3257e8.");

    let listed = h.call(&token, "list_tags", json!({})).await;
    let urgent = listed
        .json
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| t["name"] == "Urgent")
        .count();
    assert_eq!(urgent, 1, "{}", listed.json);
}

#[tokio::test]
async fn several_workspaces_need_a_workspace_id() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-tags-ws");
    let c = seed_catalog(&h, &user).await;
    let other = new_id("workspace");
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "workspaces",
                &other,
                json!({"name": "Second", "color": "#000000", "created_at": t, "updated_at": t})
            )]),
        )
        .await;
    let token = h.token(&user);

    let unsaid = h
        .call(&token, "create_tag", json!({"name": "Waiting"}))
        .await;
    assert!(unsaid.is_error);
    assert_eq!(
        unsaid.text,
        "This account has several workspaces: give workspace_id (an id from list_workspaces)."
    );
    let said = h
        .call(
            &token,
            "create_tag",
            json!({"name": "Waiting", "workspace_id": other}),
        )
        .await;
    assert!(!said.is_error, "{}", said.text);
    assert_eq!(said.json["tag"]["workspace_id"], other);

    // a tag of the second workspace does not go on a task of the first
    let tag = said.json["tag"]["id"].as_str().unwrap();
    let crossed = h
        .call(
            &token,
            "tag_task",
            json!({"task_id": c.open, "tag_id": tag}),
        )
        .await;
    assert!(crossed.is_error);
    assert_eq!(
        crossed.text,
        "That tag belongs to another workspace than the task."
    );
}

#[tokio::test]
async fn a_tag_goes_on_a_task_once_and_comes_off_again() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-tagging");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let made = h
        .call(&token, "create_tag", json!({"name": "Urgent"}))
        .await;
    let tag = made.json["tag"]["id"].as_str().unwrap().to_string();
    let pair = format!("{}:{tag}", c.open);

    let on = h
        .call(
            &token,
            "tag_task",
            json!({"task_id": c.open, "tag_id": tag}),
        )
        .await;
    assert!(!on.is_error, "{}", on.text);
    assert_eq!(on.json["changed"], true);
    let row = h.inner.row("task_tags", &pair).await.unwrap();
    assert_eq!(row["task_id"], c.open);
    assert_eq!(row["tag_id"], tag);

    let twice = h
        .call(
            &token,
            "tag_task",
            json!({"task_id": c.open, "tag_id": tag}),
        )
        .await;
    assert!(!twice.is_error, "{}", twice.text);
    assert_eq!(twice.json["changed"], false);

    let task = h.call(&token, "get_task", json!({"task_id": c.open})).await;
    assert_eq!(
        task.json["task"]["tags"],
        json!([{"id": tag, "name": "Urgent"}])
    );
    let listed = h
        .call(&token, "list_tasks", json!({"search": "Write invoice"}))
        .await;
    assert_eq!(
        listed.json[0]["tags"],
        json!([{"id": tag, "name": "Urgent"}])
    );

    let off = h
        .call(
            &token,
            "untag_task",
            json!({"task_id": c.open, "tag_id": tag}),
        )
        .await;
    assert!(!off.is_error, "{}", off.text);
    assert_eq!(off.json["changed"], true);
    assert!(h.inner.row("task_tags", &pair).await.is_none());
    let again = h
        .call(
            &token,
            "untag_task",
            json!({"task_id": c.open, "tag_id": tag}),
        )
        .await;
    assert_eq!(again.json["changed"], false);
}

#[tokio::test]
async fn an_archived_tag_is_not_put_on_a_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-tag-archived");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let made = h.call(&token, "create_tag", json!({"name": "Old"})).await;
    let tag = made.json["tag"]["id"].as_str().unwrap().to_string();
    h.inner
        .upload_ok(
            &c.device,
            json!([patch(
                1,
                "tags",
                &tag,
                json!({"archived": 1, "updated_at": "2030-01-01T00:00:00.000Z"})
            )]),
        )
        .await;

    let on = h
        .call(
            &token,
            "tag_task",
            json!({"task_id": c.open, "tag_id": tag}),
        )
        .await;
    assert!(on.is_error);
    assert_eq!(
        on.text,
        "That tag is archived; unarchive it in the app first."
    );
    let missing = h
        .call(
            &token,
            "tag_task",
            json!({"task_id": c.open, "tag_id": new_id("tag")}),
        )
        .await;
    assert_eq!(missing.text, "No tag with that id in your account.");
}

#[tokio::test]
async fn a_client_is_created_and_changed() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-clients");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let made = h
        .call(
            &token,
            "create_client",
            json!({"name": "  Globex ", "hourly_rate_cents": 9000, "currency": "usd"}),
        )
        .await;
    assert!(!made.is_error, "{}", made.text);
    let client = &made.json["client"];
    assert_eq!(client["name"], "Globex");
    assert_eq!(client["color"], "#3257e8");
    assert_eq!(client["currency"], "USD");
    assert_eq!(client["hourly_rate_cents"], 9000);
    assert_eq!(client["workspace_id"], c.device.workspace);
    let id = client["id"].as_str().unwrap().to_string();
    let log = h.inner.log("clients", &id).await;
    assert_eq!(log.last().unwrap()["device_id"], "ai-assistant");

    let changed = h
        .call(
            &token,
            "update_client",
            json!({"client_id": id, "name": "Globex Inc.", "hourly_rate_cents": null}),
        )
        .await;
    assert!(!changed.is_error, "{}", changed.text);
    assert_eq!(changed.json["client"]["name"], "Globex Inc.");
    assert_eq!(changed.json["client"]["hourly_rate_cents"], json!(null));
    assert_eq!(changed.json["client"]["currency"], "USD", "left out, kept");

    let kept = h
        .call(
            &token,
            "update_client",
            json!({"client_id": id, "color": "#00AA00"}),
        )
        .await;
    assert_eq!(kept.json["client"]["name"], "Globex Inc.", "{}", kept.text);
    assert_eq!(kept.json["client"]["color"], "#00aa00");

    let archived = h
        .call(
            &token,
            "update_client",
            json!({"client_id": id, "archived": true}),
        )
        .await;
    assert_eq!(
        archived.json["client"]["archived"], true,
        "{}",
        archived.text
    );
    let listed = h.call(&token, "list_clients", json!({})).await;
    assert!(!listed.text.contains("Globex"), "{}", listed.text);
}

#[tokio::test]
async fn client_writes_refuse_bad_values_and_others_clients() {
    let h = McpHarness::start().await;
    let (a, b) = (
        unique_user_id("mcp-clients-a"),
        unique_user_id("mcp-clients-b"),
    );
    seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let token = h.token(&a);

    for (tool, args, sentence) in [
        (
            "create_client",
            json!({"name": " "}),
            "The client's name must be 1–200 characters.",
        ),
        (
            "create_client",
            json!({"name": "X", "color": "red"}),
            "color must be a #rrggbb hex value, e.g. #3257e8.",
        ),
        (
            "create_client",
            json!({"name": "X", "hourly_rate_cents": -1}),
            "hourly_rate_cents must be a whole number from 0 to 10000000.",
        ),
        (
            "create_client",
            json!({"name": "X", "currency": "EURO"}),
            "currency must be a three-letter code, e.g. EUR.",
        ),
        (
            "update_client",
            json!({"client_id": theirs.client}),
            "Give name, color, hourly_rate_cents, currency, archived or several.",
        ),
    ] {
        let answer = h.call(&token, tool, args).await;
        assert!(answer.is_error, "{tool}");
        assert_eq!(answer.text, sentence);
    }

    let other = h
        .call(
            &token,
            "update_client",
            json!({"client_id": theirs.client, "name": "Mine"}),
        )
        .await;
    assert!(other.is_error);
    assert!(other.text.contains("client"), "{}", other.text);
    assert_eq!(
        h.inner.row("clients", &theirs.client).await.unwrap()["name"],
        "Acme"
    );
}

#[tokio::test]
async fn a_client_past_the_plans_limit_needs_a_paid_plan() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-clients");
    seed_catalog(&h, &user).await;
    common::set_capabilities(&h.inner.pool, &user, common::free_with_api()).await;

    let answer = h
        .call(&h.token(&user), "create_client", json!({"name": "Second"}))
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "The change was not saved: needs a paid plan.");
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM clients WHERE user_id = $1")
        .bind(&user)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
async fn a_project_is_created_and_changed() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-projects");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let made = h
        .call(
            &token,
            "create_project",
            json!({"name": "Shop", "client_id": c.client, "default_task_type": "todo"}),
        )
        .await;
    assert!(!made.is_error, "{}", made.text);
    let project = &made.json["project"];
    assert_eq!(project["client"], "Acme");
    assert_eq!(project["default_task_type"], "todo");
    assert_eq!(project["workspace_id"], c.device.workspace);
    let id = project["id"].as_str().unwrap().to_string();
    let log = h.inner.log("projects", &id).await;
    assert_eq!(log.last().unwrap()["device_id"], "ai-assistant");

    let task = h
        .call(
            &token,
            "create_task",
            json!({"project_id": id, "title": "Pick a theme"}),
        )
        .await;
    let task_id = task.json["task"]["id"].as_str().expect("the new task");
    let row = h.inner.row("tasks", task_id).await.unwrap();
    assert_eq!(row["task_type"], "todo", "{row}");

    let changed = h
        .call(
            &token,
            "update_project",
            json!({"project_id": id, "name": "Shop relaunch", "client_id": null,
                   "hourly_rate_cents": 9000}),
        )
        .await;
    assert!(!changed.is_error, "{}", changed.text);
    let project = &changed.json["project"];
    assert_eq!(project["name"], "Shop relaunch");
    assert_eq!(project["client_id"], json!(null));
    assert_eq!(project["hourly_rate_cents"], 9000);
    assert_eq!(project["default_task_type"], "todo", "left out, kept");

    let back = h
        .call(
            &token,
            "update_project",
            json!({"project_id": id, "client_id": c.client, "archived": true}),
        )
        .await;
    assert_eq!(back.json["project"]["client"], "Acme", "{}", back.text);
    assert_eq!(back.json["project"]["archived"], true);
    let listed = h.call(&token, "list_projects", json!({})).await;
    assert!(!listed.text.contains("Shop relaunch"), "{}", listed.text);
}

#[tokio::test]
async fn project_writes_refuse_bad_values_and_others_clients() {
    let h = McpHarness::start().await;
    let (a, b) = (
        unique_user_id("mcp-projects-a"),
        unique_user_id("mcp-projects-b"),
    );
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let token = h.token(&a);

    for (tool, args, sentence) in [
        ("create_project", json!({"name": ""}), "The project's name must be 1–200 characters."),
        (
            "create_project",
            json!({"name": "X", "default_task_type": "bug"}),
            "default_task_type must be timed or todo.",
        ),
        (
            "update_project",
            json!({"project_id": mine.website}),
            "Give name, color, client_id, hourly_rate_cents, default_task_type, archived or several.",
        ),
    ] {
        let answer = h.call(&token, tool, args).await;
        assert!(answer.is_error, "{tool}");
        assert_eq!(answer.text, sentence);
    }

    // another user's client is not found, for a new project or a moved one
    let foreign = h
        .call(
            &token,
            "create_project",
            json!({"name": "X", "client_id": theirs.client}),
        )
        .await;
    assert!(foreign.is_error);
    assert!(foreign.text.contains("client"), "{}", foreign.text);
    let moved = h
        .call(
            &token,
            "update_project",
            json!({"project_id": mine.website, "client_id": theirs.client}),
        )
        .await;
    assert!(moved.is_error);
    assert_eq!(
        h.inner.row("projects", &mine.website).await.unwrap()["client_id"],
        mine.client
    );
    let other = h
        .call(
            &token,
            "update_project",
            json!({"project_id": theirs.website, "name": "Mine"}),
        )
        .await;
    assert!(other.is_error);
    assert!(other.text.contains("project"), "{}", other.text);
}

#[tokio::test]
async fn a_clients_no_project_keeps_its_client() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-projects");
    let c = seed_catalog(&h, &user).await;
    let own = format!("{}:no-project", c.client);
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "projects",
                &own,
                json!({"workspace_id": c.device.workspace, "client_id": c.client,
                       "name": "No project", "color": "#000", "created_at": t, "updated_at": t})
            )]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "update_project",
            json!({"project_id": own, "client_id": null}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(
        answer.text,
        "A client's own \"no project\" stays with its client."
    );
}

#[tokio::test]
async fn a_project_past_the_plans_limit_needs_a_paid_plan() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-projects");
    seed_catalog(&h, &user).await;
    common::set_capabilities(&h.inner.pool, &user, common::free_with_api()).await;

    let answer = h
        .call(&h.token(&user), "create_project", json!({"name": "Second"}))
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "The change was not saved: needs a paid plan.");
}

#[tokio::test]
async fn a_project_and_its_client_share_a_workspace() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-projects");
    let c = seed_catalog(&h, &user).await;
    let (second, far) = (new_id("ws"), new_id("client"));
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(
                    1,
                    "workspaces",
                    &second,
                    json!({"name": "Side", "color": "#000", "created_at": t, "updated_at": t})
                ),
                put(
                    2,
                    "clients",
                    &far,
                    json!({"workspace_id": second, "name": "Far", "color": "#000",
                           "created_at": t, "updated_at": t})
                ),
            ]),
        )
        .await;
    let token = h.token(&user);
    let refused = "That client belongs to another workspace than the project.";

    let made = h
        .call(
            &token,
            "create_project",
            json!({"name": "X", "client_id": far, "workspace_id": c.device.workspace}),
        )
        .await;
    assert_eq!(made.text, refused);
    let moved = h
        .call(
            &token,
            "update_project",
            json!({"project_id": c.website, "client_id": far}),
        )
        .await;
    assert_eq!(moved.text, refused);

    let there = h
        .call(
            &token,
            "create_project",
            json!({"name": "Far away", "client_id": far}),
        )
        .await;
    assert_eq!(
        there.json["project"]["workspace_id"], second,
        "{}",
        there.text
    );
}
