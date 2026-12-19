//! What `POST /sync/upload` refuses for a note (`apply::notes`): a type that
//! is unknown or changes, readable text in an encrypted note, a body without
//! its revision. And that the text of a refused op, or of one that changed
//! nothing, is in no row of `sync_change_log`.

mod common;

use common::tree::{note_put, CREATED};
use common::unique_user_id;
use common::upload::{
    applied, delete, ignored, new_id, patch, put, statuses, with_metadata, Device, Harness,
};
use serde_json::{json, Value};

const UNKNOWN_TYPE: &str = "unknown note type";
const TYPE_FIXED: &str = "a note's type is fixed";
const NOT_ENCRYPTED: &str = "an encrypted note's body must be encrypted";
const NO_REVISION: &str = "a note's body needs its revision";
const NO_BODY: &str = "a note's revision needs its body";
const UNKNOWN_COLOR: &str = "unknown note colour";
const BAD_PIN: &str = "a note is pinned (1) or not (0)";

const OLDER: &str = "2026-08-01T10:00:00.000Z";
const NEWER: &str = "2026-10-01T10:00:00.000Z";

fn refused(code: u16, reason: &str) -> Value {
    json!({ "status": "rejected", "code": code, "reason": reason })
}

/// The body the app's own code wrote (`src/notes/crypto/noteCipher.ts`); a
/// vitest test opens the same file with its password.
fn envelope() -> String {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/note_envelope.json")).expect("the fixture");
    fixture["body"].as_str().expect("a body").to_string()
}

/// A PUT of a note in `device`'s fixture workspace, with `columns` on top.
fn note(device: &Device, op_id: i64, id: &str, columns: Value) -> Value {
    with_columns(note_put(op_id, id, &device.workspace, None, None), columns)
}

fn with_columns(mut op: Value, columns: Value) -> Value {
    for (column, value) in columns.as_object().expect("columns") {
        op["data"][column] = value.clone();
    }
    op
}

/// The columns of an encrypted note whose text was never encrypted.
fn readable() -> Value {
    json!({ "type": "encrypted", "title": "TITLE-CANARY", "body": "PLAIN-CANARY" })
}

async fn upload_one(h: &Harness, device: &Device, op: Value) -> Value {
    h.upload_ok(device, json!([op])).await.remove(0)
}

/// A stored note of `note_type`, written as op 1.
async fn stored(h: &Harness, device: &Device, note_type: &str) -> String {
    let id = new_id("note");
    let body = match note_type {
        "encrypted" => envelope(),
        _ => "Body".to_string(),
    };
    let op = note(device, 1, &id, json!({ "type": note_type, "body": body }));
    assert_eq!(upload_one(h, device, op).await, applied(), "seeding");
    id
}

async fn logged_canaries(h: &Harness, user_id: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM sync_change_log WHERE user_id = $1 \
         AND (changed::text LIKE '%CANARY%' OR previous::text LIKE '%CANARY%')",
    )
    .bind(user_id)
    .fetch_one(&h.pool)
    .await
    .expect("searching the change log")
}

/// The op was logged, and none of the user's log rows holds a canary.
async fn assert_logged_without_text(h: &Harness, device: &Device, id: &str, status: &str) {
    let log = h.log("notes", id).await;
    let last = log.last().expect("the op is logged");
    assert_eq!(last["status"], status);
    assert_eq!(logged_canaries(h, &device.user_id).await, 0, "{log:?}");
}

#[tokio::test]
async fn an_unknown_note_type_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-type"), "desktop");
    let id = new_id("note");
    let mut without_type = note(&device, 3, &id, json!({}));
    without_type["data"].as_object_mut().unwrap().remove("type");

    let results = h
        .upload_ok(
            &device,
            json!([
                note(&device, 1, &id, json!({ "type": "secret" })),
                note(&device, 2, &id, json!({ "type": null })),
                without_type,
            ]),
        )
        .await;

    assert_eq!(results, vec![refused(400, UNKNOWN_TYPE); 3]);
    assert_eq!(h.row("notes", &id).await, None);
}

/// A pin and a colour are taken on an encrypted note as on a normal one, but
/// only a pin of 0 or 1 and a colour the app knows: neither column can carry
/// text, not even into the log of a refused op.
#[tokio::test]
async fn a_note_is_pinned_and_coloured_but_never_with_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-pin-color"), "desktop");
    let id = stored(&h, &device, "encrypted").await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "notes", &id, json!({ "pinned": 1, "color": "yellow" })),
                patch(3, "notes", &id, json!({ "color": "PLAIN-CANARY" })),
                patch(4, "notes", &id, json!({ "pinned": 2 })),
                patch(5, "notes", &id, json!({ "color": "Yellow" })),
            ]),
        )
        .await;

    assert_eq!(
        results,
        vec![
            applied(),
            refused(400, UNKNOWN_COLOR),
            refused(400, BAD_PIN),
            refused(400, UNKNOWN_COLOR),
        ]
    );
    let row = h.row("notes", &id).await.unwrap();
    assert_eq!(row["pinned"], 1);
    assert_eq!(row["color"], "yellow");
    assert_logged_without_text(&h, &device, &id, "rejected").await;

    let cleared = patch(6, "notes", &id, json!({ "pinned": 0, "color": null }));
    assert_eq!(upload_one(&h, &device, cleared).await, applied());
    let row = h.row("notes", &id).await.unwrap();
    assert_eq!(row["pinned"], 0);
    assert_eq!(row["color"], Value::Null);
}

#[tokio::test]
async fn a_notes_type_is_fixed() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-type-fixed"), "desktop");
    for (is, wanted) in [("normal", "encrypted"), ("encrypted", "normal")] {
        let id = stored(&h, &device, is).await;
        let change = json!({ "type": wanted, "body": envelope() });

        let results = h
            .upload_ok(
                &device,
                json!([
                    note(&device, 2, &id, change),
                    patch(3, "notes", &id, json!({ "type": wanted })),
                    patch(4, "notes", &id, json!({ "type": is, "title": "Renamed" })),
                ]),
            )
            .await;

        let fixed = refused(409, TYPE_FIXED);
        assert_eq!(results, vec![fixed.clone(), fixed, applied()], "{is}");
        let row = h.row("notes", &id).await.unwrap();
        assert_eq!(row["type"], is);
        assert_eq!(row["title"], "Renamed");
    }
}

#[tokio::test]
async fn readable_text_in_an_encrypted_note_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-readable"), "desktop");
    let (new, old) = (new_id("note"), stored(&h, &device, "encrypted").await);

    let results = h
        .upload_ok(
            &device,
            json!([
                note(&device, 2, &new, readable()),
                patch(
                    3,
                    "notes",
                    &old,
                    json!({ "body": "PLAIN-CANARY", "body_rev": "r2" })
                ),
                patch(4, "notes", &old, json!({ "body": null, "body_rev": "r2" })),
            ]),
        )
        .await;

    assert_eq!(results, vec![refused(400, NOT_ENCRYPTED); 3]);
    assert_eq!(h.row("notes", &new).await, None);
    let row = h.row("notes", &old).await.unwrap();
    assert_eq!(row["body"], envelope());
    assert_eq!(row["body_rev"], "r1");
    assert_logged_without_text(&h, &device, &old, "rejected").await;
}

#[tokio::test]
async fn a_body_without_its_revision_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-rev"), "desktop");
    for (note_type, body) in [("normal", "Text".to_string()), ("encrypted", envelope())] {
        let id = stored(&h, &device, note_type).await;
        let results = h
            .upload_ok(
                &device,
                json!([
                    patch(2, "notes", &id, json!({ "body": body })),
                    patch(3, "notes", &id, json!({ "body": body, "body_rev": null })),
                    patch(
                        4,
                        "notes",
                        &id,
                        json!({ "body": body, "body_rev": "r2", "body_base": "r1" })
                    ),
                ]),
            )
            .await;

        let missing = refused(400, NO_REVISION);
        assert_eq!(
            results,
            vec![missing.clone(), missing, applied()],
            "{note_type}"
        );
        assert_eq!(h.row("notes", &id).await.unwrap()["body_rev"], "r2");
    }
}

/// It would give the stored text another name, and the next save on top of
/// that name would overwrite the text.
#[tokio::test]
async fn a_revision_without_its_body_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-rev-only"), "desktop");
    let id = stored(&h, &device, "normal").await;

    let mut whole = note(&device, 5, &id, json!({ "body_rev": "r2" }));
    whole["data"].as_object_mut().unwrap().remove("body");
    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "notes", &id, json!({ "body_rev": "r2" })),
                patch(
                    3,
                    "notes",
                    &id,
                    json!({ "body_base": "r0", "title": "New" })
                ),
                patch(4, "notes", &id, json!({ "body_rev": null })),
                whole,
            ]),
        )
        .await;

    assert_eq!(results, vec![refused(400, NO_BODY); 4]);
    let row = h.row("notes", &id).await.unwrap();
    assert_eq!(row["body_rev"], "r1");
    assert_eq!(row["title"], "Note");
}

#[tokio::test]
async fn the_log_of_a_refused_note_holds_no_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-log"), "desktop");
    let id = new_id("note");

    let result = upload_one(&h, &device, note(&device, 1, &id, readable())).await;

    assert_eq!(result, refused(400, NOT_ENCRYPTED));
    assert_logged_without_text(&h, &device, &id, "rejected").await;
    let log = h.log("notes", &id).await;
    assert_eq!(log[0]["changed"]["type"], "encrypted", "the rest is kept");
    assert!(!log[0]["client_time"].is_null());
}

#[tokio::test]
async fn an_older_backfill_with_a_readable_body_leaves_no_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-backfill"), "desktop");
    let id = stored(&h, &device, "encrypted").await;
    let backfill = |op_id: i64, columns: Value| {
        let op = with_columns(
            note(&device, op_id, &id, columns),
            json!({ "updated_at": OLDER }),
        );
        with_metadata(op, "backfill")
    };

    let result = upload_one(&h, &device, backfill(2, readable())).await;
    assert_eq!(result, refused(400, NOT_ENCRYPTED));
    assert_logged_without_text(&h, &device, &id, "rejected").await;

    // The rule itself still works for a body that is encrypted.
    let sealed = json!({ "type": "encrypted", "body": envelope() });
    let result = upload_one(&h, &device, backfill(3, sealed)).await;
    assert_eq!(result, ignored("server copy is newer"));
}

#[tokio::test]
async fn a_readable_body_on_a_deleted_note_leaves_no_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-deleted"), "desktop");
    let id = stored(&h, &device, "encrypted").await;
    let deletion = patch(2, "notes", &id, json!({ "deleted_at": NEWER }));
    assert_eq!(upload_one(&h, &device, deletion).await, applied());

    let undelete = json!({ "deleted_at": null, "body": "PLAIN-CANARY", "body_rev": "r2" });
    let result = upload_one(&h, &device, patch(3, "notes", &id, undelete)).await;

    assert_eq!(result, refused(400, NOT_ENCRYPTED));
    assert_logged_without_text(&h, &device, &id, "rejected").await;
}

#[tokio::test]
async fn a_patch_of_an_unknown_note_leaves_no_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-unknown"), "desktop");
    let id = new_id("note");
    let edit = json!({
        "title": "TITLE-CANARY", "body": "PLAIN-CANARY", "body_rev": "r2", "updated_at": CREATED
    });
    let op = patch(1, "notes", &id, edit);

    let first = upload_one(&h, &device, op.clone()).await;
    let again = upload_one(&h, &device, op).await;

    assert_eq!(first, ignored("no such row"));
    assert_eq!(again, first, "a re-sent op gets the same answer");
    assert_logged_without_text(&h, &device, &id, "ignored").await;
    let log = h.log("notes", &id).await;
    assert_eq!(log.len(), 1);
    assert_eq!(
        log[0]["changed"],
        json!({ "body_rev": "r2", "updated_at": CREATED })
    );
}

#[tokio::test]
async fn an_encrypted_note_cannot_pass_as_a_normal_one() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-disguise"), "desktop");
    let id = stored(&h, &device, "encrypted").await;
    let disguised = with_columns(
        json!({ "data": readable() }),
        json!({ "type": "normal", "body_rev": "r2" }),
    );

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "notes", &id, disguised["data"].clone()),
                note(&device, 3, &id, disguised["data"].clone()),
            ]),
        )
        .await;

    assert_eq!(results, vec![refused(409, TYPE_FIXED); 2]);
    assert_eq!(h.row("notes", &id).await.unwrap()["body"], envelope());
    assert_logged_without_text(&h, &device, &id, "rejected").await;
}

/// Ops that fail before anybody can look at the note's type.
#[tokio::test]
async fn the_log_of_a_malformed_note_op_holds_no_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-malformed"), "desktop");
    let id = new_id("note");
    let mut unknown_operation = note(&device, 5, &id, readable());
    unknown_operation["op"] = json!("MERGE");

    let results = h
        .upload_ok(
            &device,
            json!([
                put(1, "notes", &id, json!("PLAIN-CANARY")),
                put(2, "notes", &id, json!(["PLAIN-CANARY"])),
                note(&device, 3, &id, json!({ "text": "PLAIN-CANARY" })),
                note(
                    &device,
                    4,
                    &id,
                    json!({ "body": { "text": "PLAIN-CANARY" } })
                ),
                unknown_operation,
                note(&device, 6, &id, json!({ "title": "CANARY\u{0}" })),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["rejected"; 6]);
    assert_eq!(h.log("notes", &id).await.len(), 6);
    assert_logged_without_text(&h, &device, &id, "rejected").await;
}

/// Refusals that come after the note's own checks: the op passes as a normal
/// note, and its text still stays out of the log.
#[tokio::test]
async fn the_log_of_a_note_refused_later_on_holds_no_text() {
    let h = Harness::start().await;
    let owner = h.device(&unique_user_id("note-owner"), "desktop");
    let device = h.device(&unique_user_id("note-late"), "desktop");
    let id = new_id("note");
    let foreign = stored(&h, &owner, "encrypted").await;
    let text = json!({ "title": "TITLE-CANARY", "body": "PLAIN-CANARY", "body_rev": "r2" });
    let mut no_day = note(&device, 2, &id, text.clone());
    no_day["data"].as_object_mut().unwrap().remove("note_date");

    let results = h
        .upload_ok(
            &device,
            json!([
                with_columns(
                    note(&device, 1, &id, text.clone()),
                    json!({ "project_id": "gone" })
                ),
                no_day,
                note(&device, 3, &foreign, text.clone()),
                patch(4, "notes", &foreign, text),
            ]),
        )
        .await;

    let codes: Vec<&Value> = results.iter().map(|r| &r["code"]).collect();
    assert_eq!(codes, [409, 400, 403, 403]);
    assert_eq!(h.log_count(&device.user_id).await, 4);
    assert_eq!(logged_canaries(&h, &device.user_id).await, 0);
}

/// A DELETE needs no data; whatever comes with one is not written down.
#[tokio::test]
async fn the_data_of_a_deleted_note_leaves_no_text() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-delete"), "desktop");
    let (id, ghost) = (stored(&h, &device, "encrypted").await, new_id("note"));
    let with_text = |op_id: i64, id: &str| {
        let mut op = delete(op_id, "notes", id);
        op["data"] = readable();
        op
    };

    let results = h
        .upload_ok(&device, json!([with_text(2, &id), with_text(3, &ghost)]))
        .await;

    assert_eq!(results, vec![applied(), ignored("no such row")]);
    assert_logged_without_text(&h, &device, &id, "applied").await;
    assert_logged_without_text(&h, &device, &ghost, "ignored").await;
}

#[tokio::test]
async fn a_real_envelope_is_taken() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-envelope"), "desktop");
    let id = stored(&h, &device, "encrypted").await;

    assert_eq!(h.row("notes", &id).await.unwrap()["body"], envelope());
    let log = h.log("notes", &id).await;
    assert_eq!(log.len(), 1);
    assert_eq!(log[0]["changed"]["body"], envelope(), "logged unchanged");
}

#[tokio::test]
async fn a_normal_notes_text_is_logged_when_it_is_written() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-normal"), "desktop");
    let id = stored(&h, &device, "normal").await;
    let edit = json!({ "title": "New", "body": "New text", "body_rev": "r2", "body_base": "r1" });

    let op = patch(2, "notes", &id, edit.clone());
    assert_eq!(upload_one(&h, &device, op).await, applied());

    let log = h.log("notes", &id).await;
    assert_eq!(log[1]["changed"], edit);
    assert_eq!(
        log[1]["previous"],
        json!({ "title": "Note", "body": "Body", "body_rev": "r1", "body_base": null })
    );
}
