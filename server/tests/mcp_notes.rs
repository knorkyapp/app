//! The note tools and routes (`ops::notes`): a normal note is read, made,
//! changed and deleted as the app does it; an encrypted note shows and
//! changes only its title, day and place, never its text.

mod common;

use common::mcp::{seed_catalog, Catalog, McpHarness};
use common::rest::RestHarness;
use common::unique_user_id;
use common::upload::{new_id, patch, put};
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};

const T: &str = "2026-12-01T08:00:00.000Z";
/// Later than any write the tests make through the tools.
const LATER: &str = "2099-01-01T08:00:00.000Z";

/// The body the app's own code wrote (`src/notes/crypto/noteCipher.ts`).
fn envelope() -> String {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/note_envelope.json")).expect("the fixture");
    fixture["body"].as_str().expect("a body").to_string()
}

/// A normal and an encrypted note, written by the user's desk.
async fn seed_notes(h: &McpHarness, c: &Catalog) -> (String, String) {
    let (plain, vault) = (new_id("note"), new_id("note"));
    let ws = &c.device.workspace;
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(20, "notes", &plain, json!({"workspace_id": ws, "client_id": c.client, "project_id": null,
                    "type": "normal", "title": "Call with Acme", "body": "Launch on Monday.", "body_rev": "r1",
                    "note_date": "2026-12-01", "created_at": T, "updated_at": T, "deleted_at": null})),
                put(21, "notes", &vault, json!({"workspace_id": ws, "client_id": null, "project_id": null,
                    "type": "encrypted", "title": "Bank codes", "body": envelope(), "body_rev": "v1",
                    "note_date": "2026-12-02", "created_at": T, "updated_at": T, "deleted_at": null})),
            ]),
        )
        .await;
    (plain, vault)
}

#[tokio::test]
async fn a_note_is_created_read_changed_and_deleted() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let made = h
        .call(
            &token,
            "create_note",
            json!({"title": " Kick-off ", "text": "# Agenda", "note_date": "2026-12-18", "project_id": c.website}),
        )
        .await;
    assert!(!made.is_error, "{}", made.text);
    let note = &made.json["note"];
    let id = note["id"].as_str().unwrap().to_string();
    assert_eq!(note["title"], "Kick-off");
    assert_eq!(note["text"], "# Agenda");
    assert_eq!(note["type"], "normal");
    assert_eq!(note["project"], "Website");
    assert_eq!(note["client_id"], Value::Null);
    let row = h.inner.row("notes", &id).await.unwrap();
    assert_eq!(row["workspace_id"], json!(c.device.workspace));
    assert_eq!(row["body_base"], Value::Null);
    let first_rev = row["body_rev"].clone();
    assert!(first_rev.is_string());
    assert_eq!(note["text_rev"], first_rev);
    let log = h.inner.log("notes", &id).await;
    assert_eq!(log.last().unwrap()["device_id"], "ai-assistant");

    let changed = h
        .call(
            &token,
            "update_note",
            json!({"note_id": id, "text": "# Agenda\n- dates", "base_rev": first_rev, "client_id": c.client}),
        )
        .await;
    assert!(!changed.is_error, "{}", changed.text);
    assert_eq!(changed.json["note"]["text"], "# Agenda\n- dates");
    assert_eq!(changed.json["note"]["client"], "Acme");
    assert_eq!(changed.json["note"]["project_id"], Value::Null);
    let row = h.inner.row("notes", &id).await.unwrap();
    // written on top of the stored version: an edit, no conflict copy
    assert_eq!(row["body_base"], first_rev);
    assert_ne!(row["body_rev"], first_rev);
    let copies: i64 = sqlx::query_scalar("SELECT count(*) FROM notes WHERE conflict_of = $1")
        .bind(&id)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(copies, 0);

    let read = h.call(&token, "get_note", json!({"note_id": id})).await;
    assert_eq!(read.json["note"]["text"], "# Agenda\n- dates");

    let gone = h.call(&token, "delete_note", json!({"note_id": id})).await;
    assert!(!gone.is_error, "{}", gone.text);
    assert!(h.inner.row("notes", &id).await.unwrap()["deleted_at"].is_string());
    let after = h.call(&token, "get_note", json!({"note_id": id})).await;
    assert!(after.is_error);
    assert_eq!(after.text, "No note with that id in your account.");
}

#[tokio::test]
async fn notes_are_listed_newest_day_first_without_their_text() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-list");
    let c = seed_catalog(&h, &user).await;
    let (plain, vault) = seed_notes(&h, &c).await;
    let token = h.token(&user);

    let all = h.call(&token, "list_notes", json!({})).await;
    assert!(!all.is_error, "{}", all.text);
    let ids: Vec<&str> = all
        .json
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [vault.as_str(), plain.as_str()]);
    assert!(all.json[0].get("text").is_none());
    assert_eq!(all.json[0]["encrypted"], true);
    assert_eq!(all.json[1]["client"], "Acme");

    let of_client = h
        .call(&token, "list_notes", json!({"client_id": c.client}))
        .await;
    assert_eq!(of_client.json.as_array().unwrap().len(), 1);
    let by_text = h
        .call(&token, "list_notes", json!({"search": "monday"}))
        .await;
    assert_eq!(by_text.json[0]["id"], json!(plain));
    let by_day = h
        .call(&token, "list_notes", json!({"from": "2026-12-02"}))
        .await;
    assert_eq!(by_day.json.as_array().unwrap().len(), 1);
    let bad_day = h
        .call(&token, "list_notes", json!({"to": "02.12.2026"}))
        .await;
    assert!(bad_day.is_error);
}

#[tokio::test]
async fn an_encrypted_notes_text_is_neither_shown_nor_changed() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-sealed");
    let c = seed_catalog(&h, &user).await;
    let (_, vault) = seed_notes(&h, &c).await;
    let token = h.token(&user);
    let sealed = envelope();

    let read = h.call(&token, "get_note", json!({"note_id": vault})).await;
    assert!(!read.is_error, "{}", read.text);
    assert_eq!(read.json["note"]["text"], Value::Null);
    assert!(read.json["note"]["why_no_text"]
        .as_str()
        .unwrap()
        .contains("encrypted"));
    assert!(
        !read.text.contains(&sealed),
        "the envelope must not be handed out"
    );

    let write = h
        .call(
            &token,
            "update_note",
            json!({"note_id": vault, "text": "readable"}),
        )
        .await;
    assert!(write.is_error);
    assert!(
        write.text.contains("only be changed in the app"),
        "{}",
        write.text
    );
    assert_eq!(
        h.inner.row("notes", &vault).await.unwrap()["body"],
        json!(sealed)
    );

    let renamed = h
        .call(
            &token,
            "update_note",
            json!({"note_id": vault, "title": "Codes", "note_date": "2026-12-03"}),
        )
        .await;
    assert!(!renamed.is_error, "{}", renamed.text);
    let row = h.inner.row("notes", &vault).await.unwrap();
    assert_eq!(row["title"], "Codes");
    assert_eq!(row["body"], json!(sealed));
    assert_eq!(row["body_rev"], "v1");

    let delete = h
        .call(&token, "delete_note", json!({"note_id": vault}))
        .await;
    assert!(delete.is_error);
    assert_eq!(
        h.inner.row("notes", &vault).await.unwrap()["deleted_at"],
        Value::Null
    );
}

#[tokio::test]
async fn note_writes_refuse_bad_values_and_others_notes() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-note-a"), unique_user_id("mcp-note-b"));
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let (their_note, _) = seed_notes(&h, &theirs).await;
    let token = h.token(&a);

    let both = h
        .call(
            &token,
            "create_note",
            json!({"title": "x", "note_date": "2026-12-18", "client_id": mine.client, "project_id": mine.website}),
        )
        .await;
    assert!(both.is_error);
    assert!(both.text.contains("not both"), "{}", both.text);

    let no_title = h
        .call(
            &token,
            "create_note",
            json!({"title": "  ", "note_date": "2026-12-18"}),
        )
        .await;
    assert!(no_title.is_error);
    let too_long = h
        .call(
            &token,
            "create_note",
            json!({"title": "x", "note_date": "2026-12-18", "text": "x".repeat(200 * 1024 + 1)}),
        )
        .await;
    assert!(too_long.is_error);
    let their_client = h
        .call(
            &token,
            "create_note",
            json!({"title": "x", "note_date": "2026-12-18", "client_id": theirs.client}),
        )
        .await;
    assert_eq!(their_client.text, "No client with that id in your account.");

    for (tool, args) in [
        ("get_note", json!({"note_id": their_note})),
        (
            "update_note",
            json!({"note_id": their_note, "title": "mine"}),
        ),
        ("delete_note", json!({"note_id": their_note})),
    ] {
        let answer = h.call(&token, tool, args).await;
        assert_eq!(
            answer.text, "No note with that id in your account.",
            "{tool}"
        );
    }
    let row = h.inner.row("notes", &their_note).await.unwrap();
    assert_eq!(row["title"], "Call with Acme");
    assert_eq!(row["deleted_at"], Value::Null);
}

#[tokio::test]
async fn the_rest_routes_do_what_the_tools_do_as_the_api() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-notes");
    let c = seed_catalog(&h.mcp, &user).await;
    let (_, vault) = seed_notes(&h.mcp, &c).await;
    let key = h.key(&user).await;

    let made = h
        .send(
            &key,
            Method::POST,
            "/api/v1/notes",
            Some(&json!({"title": "From a script", "text": "hello", "note_date": "2026-12-18"})),
        )
        .await;
    assert_eq!(made.status, StatusCode::OK, "{}", made.json);
    let id = made.json["note"]["id"].as_str().unwrap().to_string();
    assert_eq!(
        h.mcp.inner.log("notes", &id).await.last().unwrap()["device_id"],
        "api"
    );

    let path = format!("/api/v1/notes/{id}");
    let rev = made.json["note"]["text_rev"].clone();
    let changed = h
        .send(
            &key,
            Method::PATCH,
            &path,
            Some(&json!({"text": "hello again", "base_rev": rev})),
        )
        .await;
    assert_eq!(changed.status, StatusCode::OK, "{}", changed.json);
    let read = h.send(&key, Method::GET, &path, None).await;
    assert_eq!(read.json["note"]["text"], "hello again");
    let added = h
        .send(
            &key,
            Method::POST,
            &format!("{path}/append"),
            Some(&json!({"text": "- one more"})),
        )
        .await;
    assert_eq!(added.status, StatusCode::OK, "{}", added.json);
    assert_eq!(added.json["note"]["text"], "hello again\n- one more");
    let list = h
        .send(&key, Method::GET, "/api/v1/notes?search=script", None)
        .await;
    assert_eq!(list.json[0]["id"], json!(id));

    let sealed = h
        .send(
            &key,
            Method::PATCH,
            &format!("/api/v1/notes/{vault}"),
            Some(&json!({"text": "x", "base_rev": "v1"})),
        )
        .await;
    assert_eq!(
        sealed.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        sealed.json
    );
    assert_eq!(
        h.mcp.inner.row("notes", &vault).await.unwrap()["body"],
        json!(envelope())
    );

    let gone = h.send(&key, Method::DELETE, &path, None).await;
    assert_eq!(gone.status, StatusCode::OK, "{}", gone.json);
    assert_eq!(gone.json["deleted"]["id"], json!(id));
    let after = h.send(&key, Method::GET, &path, None).await;
    assert_eq!(after.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_text_written_on_an_old_version_is_refused_and_the_newer_one_kept() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-stale");
    let c = seed_catalog(&h, &user).await;
    let (plain, _) = seed_notes(&h, &c).await;
    let token = h.token(&user);

    let read = h.call(&token, "get_note", json!({"note_id": plain})).await;
    assert_eq!(read.json["note"]["text_rev"], "r1");
    // the user types on the desk meanwhile
    h.inner
        .upload_ok(
            &c.device,
            json!([patch(
                30,
                "notes",
                &plain,
                json!({"body": "Launch on Monday. Bring slides.",
                "body_rev": "r2", "body_base": "r1", "updated_at": LATER})
            )]),
        )
        .await;

    let stale = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "text": "Launch on Tuesday.", "base_rev": "r1"}),
        )
        .await;
    assert!(stale.is_error);
    assert!(
        stale.text.contains("changed since it was read"),
        "{}",
        stale.text
    );
    let without = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "text": "Launch on Tuesday."}),
        )
        .await;
    assert!(without.is_error);
    assert!(without.text.contains("base_rev"), "{}", without.text);
    let row = h.inner.row("notes", &plain).await.unwrap();
    assert_eq!(row["body"], "Launch on Monday. Bring slides.");
    assert_eq!(row["body_rev"], "r2");
}

#[tokio::test]
async fn a_devices_offline_edit_after_an_api_edit_becomes_a_copy_not_lost() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-offline");
    let c = seed_catalog(&h, &user).await;
    let (plain, _) = seed_notes(&h, &c).await;
    let token = h.token(&user);

    let api = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "text": "From the assistant.", "base_rev": "r1"}),
        )
        .await;
    assert!(!api.is_error, "{}", api.text);
    // the desk wrote on top of r1 while offline
    h.inner
        .upload_ok(
            &c.device,
            json!([patch(
                40,
                "notes",
                &plain,
                json!({"body": "Typed offline.",
                "body_rev": "d1", "body_base": "r1", "updated_at": LATER})
            )]),
        )
        .await;
    assert_eq!(
        h.inner.row("notes", &plain).await.unwrap()["body"],
        "From the assistant."
    );
    let copy: String = sqlx::query_scalar("SELECT body FROM notes WHERE conflict_of = $1")
        .bind(&plain)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(copy, "Typed offline.");
}

#[tokio::test]
async fn the_same_text_again_keeps_its_version() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-same");
    let c = seed_catalog(&h, &user).await;
    let (plain, _) = seed_notes(&h, &c).await;
    let token = h.token(&user);

    // an assistant renaming the note often sends the text it read along
    let renamed = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "title": "Acme call", "text": "Launch on Monday."}),
        )
        .await;
    assert!(!renamed.is_error, "{}", renamed.text);
    let row = h.inner.row("notes", &plain).await.unwrap();
    assert_eq!(row["title"], "Acme call");
    assert_eq!(row["body_rev"], "r1");
}

#[tokio::test]
async fn search_never_looks_into_an_encrypted_notes_text() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-search");
    let c = seed_catalog(&h, &user).await;
    seed_notes(&h, &c).await;
    let token = h.token(&user);

    for inside_the_envelope in ["argon2id", "aes-256-gcm", "nonce"] {
        assert!(envelope().contains(inside_the_envelope));
        let found = h
            .call(&token, "list_notes", json!({"search": inside_the_envelope}))
            .await;
        assert_eq!(found.json, json!([]), "{inside_the_envelope}");
    }
    let by_title = h
        .call(&token, "list_notes", json!({"search": "bank"}))
        .await;
    assert_eq!(by_title.json.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn a_notes_place_changes_within_the_account_only() {
    let h = McpHarness::start().await;
    let (a, b) = (
        unique_user_id("mcp-note-place-a"),
        unique_user_id("mcp-note-place-b"),
    );
    let c = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let (plain, vault) = seed_notes(&h, &c).await;
    let token = h.token(&a);

    let other = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "client_id": theirs.client}),
        )
        .await;
    assert_eq!(other.text, "No client with that id in your account.");
    let gone = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "project_id": c.gone}),
        )
        .await;
    assert_eq!(gone.text, "No project with that id in your account.");

    let off = h
        .call(
            &token,
            "update_note",
            json!({"note_id": plain, "client_id": null}),
        )
        .await;
    assert!(!off.is_error, "{}", off.text);
    assert_eq!(off.json["note"]["client_id"], Value::Null);

    // an encrypted note moves, its text untouched
    let moved = h
        .call(
            &token,
            "update_note",
            json!({"note_id": vault, "project_id": c.website}),
        )
        .await;
    assert!(!moved.is_error, "{}", moved.text);
    let row = h.inner.row("notes", &vault).await.unwrap();
    assert_eq!(row["project_id"], json!(c.website));
    assert_eq!(row["body"], json!(envelope()));
    assert_eq!(row["body_rev"], "v1");
}

#[tokio::test]
async fn added_text_goes_after_the_newest_text_and_makes_no_copy() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-note-append");
    let c = seed_catalog(&h, &user).await;
    let (plain, vault) = seed_notes(&h, &c).await;
    let token = h.token(&user);
    // the user types on the desk; the assistant never reads the note
    h.inner
        .upload_ok(
            &c.device,
            json!([patch(
                30,
                "notes",
                &plain,
                json!({"body": "Launch on Tuesday.",
                "body_rev": "r2", "body_base": "r1", "updated_at": T})
            )]),
        )
        .await;

    // two at once: neither may lose the other's line
    let (one, two) = tokio::join!(
        h.call(
            &token,
            "append_to_note",
            json!({"note_id": plain, "text": "- slides"})
        ),
        h.call(
            &token,
            "append_to_note",
            json!({"note_id": plain, "text": "- coffee"})
        ),
    );
    assert!(!one.is_error, "{}", one.text);
    assert!(!two.is_error, "{}", two.text);
    let row = h.inner.row("notes", &plain).await.unwrap();
    let body = row["body"].as_str().unwrap();
    let mut lines: Vec<&str> = body.lines().collect();
    assert_eq!(lines.remove(0), "Launch on Tuesday.");
    lines.sort_unstable();
    assert_eq!(lines, ["- coffee", "- slides"]);
    let copies: i64 = sqlx::query_scalar("SELECT count(*) FROM notes WHERE conflict_of = $1")
        .bind(&plain)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(copies, 0);

    let empty = h
        .call(
            &token,
            "append_to_note",
            json!({"note_id": plain, "text": " \n"}),
        )
        .await;
    assert!(empty.is_error);
    let too_long = h
        .call(
            &token,
            "append_to_note",
            json!({"note_id": plain, "text": "x".repeat(200 * 1024)}),
        )
        .await;
    assert!(too_long.is_error);
    assert!(
        too_long.text.contains("at most 200 KB"),
        "{}",
        too_long.text
    );
    assert_eq!(h.inner.row("notes", &plain).await.unwrap()["body"], body);

    let sealed = h
        .call(
            &token,
            "append_to_note",
            json!({"note_id": vault, "text": "readable"}),
        )
        .await;
    assert!(sealed.is_error);
    assert!(
        sealed.text.contains("only be changed in the app"),
        "{}",
        sealed.text
    );
    assert_eq!(
        h.inner.row("notes", &vault).await.unwrap()["body"],
        json!(envelope())
    );

    let stranger = h.token(&unique_user_id("mcp-note-append-b"));
    let theirs = h
        .call(
            &stranger,
            "append_to_note",
            json!({"note_id": plain, "text": "hello"}),
        )
        .await;
    assert!(theirs.is_error);
}
