//! Two devices write the same note's text (`apply::note_conflict`): the
//! stored text stays, and the other one is kept as a second note, the
//! conflict copy. In most tests device A saved `a1` on top of `r0` while
//! device B was offline, still on `r0`.

mod common;

use common::tree::{client_put, note_put, project_put, soft_delete, DELETED_AT};
use common::upload::{
    applied, delete, ignored, new_id, patch, put, with_metadata, Device, Harness,
};
use common::{database_url, unique_user_id};
use serde_json::{json, Value};
use sqlx::Connection;

const KEPT: &str = "kept as a separate copy";
/// When A saved, and a moment before and after it.
const SAVED_AT: &str = "2026-09-02T10:00:00.000Z";
const EARLIER: &str = "2026-09-01T18:00:00.000Z";
const LATER: &str = "2026-09-03T10:00:00.000Z";

fn refused(code: u16, reason: &str) -> Value {
    json!({ "status": "rejected", "code": code, "reason": reason })
}

/// A body the app's own code wrote.
fn envelope() -> String {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/note_envelope.json")).expect("the fixture");
    fixture["body"].as_str().expect("a body").to_string()
}

fn text_of(rev: &str) -> String {
    format!("Text {rev}")
}

/// What a device sends when the text was saved as `rev` on top of `base`.
fn save(rev: &str, base: &str) -> Value {
    json!({ "body": text_of(rev), "body_rev": rev, "body_base": base, "updated_at": LATER })
}

fn with(mut data: Value, columns: Value) -> Value {
    for (column, value) in columns.as_object().expect("columns") {
        data[column] = value.clone();
    }
    data
}

struct Notes {
    h: Harness,
    a: Device,
    b: Device,
    client: String,
    id: String,
}

impl Notes {
    /// A client's note at `r0`, known to both devices.
    async fn at_r0(note_type: &str) -> Notes {
        let h = Harness::start().await;
        let user = unique_user_id("note-conflict");
        let (a, b) = (h.device(&user, "a"), h.device(&user, "b"));
        let notes = Notes {
            h,
            a,
            b,
            client: new_id("client"),
            id: new_id("note"),
        };
        let client = client_put(1, &notes.client, &notes.a.workspace);
        notes.send(&notes.a, client, applied()).await;
        let body = match note_type {
            "encrypted" => json!({ "type": "encrypted", "body": envelope() }),
            _ => json!({}),
        };
        let note = put(2, "notes", &notes.id, with(notes.whole("r0", ""), body));
        notes.send(&notes.a, note, applied()).await;
        notes
    }

    /// The same, and A has saved `a1`.
    async fn after_a1() -> Notes {
        let notes = Notes::at_r0("normal").await;
        notes.a_saves(3, "a1", "r0").await;
        notes
    }

    async fn a_saves(&self, op_id: i64, rev: &str, base: &str) {
        let data = with(save(rev, base), json!({ "updated_at": SAVED_AT }));
        let op = patch(op_id, "notes", &self.id, data);
        self.send(&self.a, op, applied()).await;
    }

    /// Every column of the note as a device holds it with the text `rev`.
    fn whole(&self, rev: &str, base: &str) -> Value {
        let mut op = note_put(0, &self.id, &self.a.workspace, Some(&self.client), None);
        let base = (!base.is_empty()).then_some(base);
        with(
            op["data"].take(),
            json!({ "body": text_of(rev), "body_rev": rev, "body_base": base }),
        )
    }

    /// The first-sign-in upload of the note as B holds it.
    fn backfill(&self, op_id: i64, rev: &str, base: &str, at: &str) -> Value {
        let data = with(self.whole(rev, base), json!({ "updated_at": at }));
        with_metadata(put(op_id, "notes", &self.id, data), "backfill")
    }

    async fn send(&self, device: &Device, op: Value, answer: Value) {
        let results = self.h.upload_ok(device, json!([op])).await;
        assert_eq!(results, [answer], "{op}");
    }

    /// B patches the note.
    async fn b_sends(&self, op_id: i64, data: Value, answer: Value) {
        self.send(&self.b, patch(op_id, "notes", &self.id, data), answer)
            .await;
    }

    async fn note(&self) -> Value {
        self.h.row("notes", &self.id).await.expect("the note")
    }

    /// The note's conflict copies, by id.
    async fn copies(&self) -> Vec<Value> {
        sqlx::query_scalar(
            "SELECT to_jsonb(n) FROM notes n WHERE conflict_of = $1 AND user_id = $2 ORDER BY id",
        )
        .bind(&self.id)
        .bind(&self.a.user_id)
        .fetch_all(&self.h.pool)
        .await
        .expect("reading the copies")
    }

    async fn only_copy(&self) -> Value {
        let copies = self.copies().await;
        assert_eq!(copies.len(), 1, "exactly one copy: {copies:?}");
        copies[0].clone()
    }

    async fn assert_text(&self, rev: &str) {
        let note = self.note().await;
        assert_eq!(note["body_rev"], rev);
        assert_eq!(note["body"], text_of(rev));
    }

    /// `rev`'s text is in exactly one copy, and the note still holds `stored`.
    async fn assert_kept(&self, rev: &str, stored: &str) {
        self.assert_text(stored).await;
        let copy = self.only_copy().await;
        assert_eq!(copy["body_rev"], rev);
        assert_eq!(copy["body"], text_of(rev));
    }

    async fn assert_no_copy(&self) {
        assert_eq!(self.copies().await, Vec::<Value>::new());
    }
}

#[tokio::test]
async fn offline_edits_become_one_copy() {
    let n = Notes::after_a1().await;
    for (op_id, rev, base) in [(1, "b1", "r0"), (2, "b2", "b1"), (3, "b3", "b2")] {
        n.b_sends(op_id, save(rev, base), ignored(KEPT)).await;
    }

    n.assert_kept("b3", "a1").await;
    let (note, copy) = (n.note().await, n.only_copy().await);
    assert_eq!(copy["id"], format!("{}:conflict:b1", n.id));
    assert_eq!(copy["body_base"], "b2");
    assert_eq!(copy["created_at"], LATER);
    assert_eq!(copy["updated_at"], LATER);
    assert_eq!(note["updated_at"], SAVED_AT, "nothing reached the note");
    for column in ["type", "title", "workspace_id", "client_id", "note_date"] {
        assert_eq!(copy[column], note[column], "{column}");
    }
    assert_eq!(copy["client_id"], n.client);

    let log = n.h.log("notes", copy["id"].as_str().unwrap()).await;
    let written: Vec<_> = log
        .iter()
        .map(|row| (&row["status"], &row["changed"]["body_rev"]))
        .collect();
    let cascade = json!("cascade");
    let revs = [json!("b1"), json!("b2"), json!("b3")];
    assert_eq!(
        written,
        revs.iter().map(|rev| (&cascade, rev)).collect::<Vec<_>>()
    );
    assert_eq!(log[1]["previous"]["body"], text_of("b1"));
}

#[tokio::test]
async fn a_title_change_in_the_same_op_still_reaches_the_note() {
    let n = Notes::after_a1().await;
    let data = with(save("b1", "r0"), json!({ "title": "Renamed" }));
    n.b_sends(1, data, applied()).await;

    n.assert_kept("b1", "a1").await;
    assert_eq!(n.note().await["title"], "Renamed");
    let log = n.h.log("notes", &n.id).await;
    assert_eq!(
        log.last().unwrap()["changed"],
        json!({ "title": "Renamed", "updated_at": LATER }),
        "the note's history names only what reached the note"
    );
}

#[tokio::test]
async fn an_edit_on_top_of_the_stored_version_makes_no_copy() {
    let n = Notes::after_a1().await;
    n.b_sends(1, save("b1", "a1"), applied()).await;

    n.assert_text("b1").await;
    n.assert_no_copy().await;
}

#[tokio::test]
async fn the_same_op_sent_twice_makes_no_second_copy() {
    let n = Notes::after_a1().await;
    n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
    n.b_sends(1, save("b1", "r0"), ignored("already recorded"))
        .await;
    let with_title = with(save("b1", "r0"), json!({ "title": "Renamed" }));
    n.b_sends(2, with_title, applied()).await;

    n.assert_kept("b1", "a1").await;
    assert_eq!(n.note().await["title"], "Renamed");
}

#[tokio::test]
async fn a_resent_title_does_not_overwrite_a_newer_one() {
    let n = Notes::after_a1().await;
    let data = with(save("b1", "r0"), json!({ "title": "From B" }));
    n.b_sends(1, data.clone(), applied()).await;
    let newer = json!({ "title": "Newer", "updated_at": LATER });
    n.send(&n.a, patch(4, "notes", &n.id, newer), applied())
        .await;

    n.b_sends(1, data, applied()).await;

    assert_eq!(n.note().await["title"], "Newer");
    n.assert_kept("b1", "a1").await;
}

#[tokio::test]
async fn a_middle_save_sent_again_makes_no_second_copy() {
    let n = Notes::after_a1().await;
    for (op_id, rev, base) in [
        (1, "b1", "r0"),
        (2, "b2", "b1"),
        (3, "b3", "b2"),
        (4, "b2", "b1"),
    ] {
        n.b_sends(op_id, save(rev, base), ignored(KEPT)).await;
    }

    n.assert_kept("b3", "a1").await;
}

#[tokio::test]
async fn an_edit_made_while_signed_out_is_kept() {
    let n = Notes::after_a1().await;
    // B saved twice while signed out: the server never saw `b1`.
    let op = n.backfill(1, "b2", "b1", EARLIER);
    let newer = ignored("server copy is newer");
    n.send(&n.b, op.clone(), newer).await;
    n.send(&n.b, op, ignored("already recorded")).await;

    n.assert_kept("b2", "a1").await;
}

/// A newer back-fill passes the back-fill rule: the rest of the whole row
/// is written without the text.
#[tokio::test]
async fn a_newer_backfill_writes_the_note_and_keeps_its_text_apart() {
    let n = Notes::after_a1().await;
    let mut op = n.backfill(1, "b2", "b1", LATER);
    op["data"]["title"] = json!("Renamed");
    n.send(&n.b, op, applied()).await;

    n.assert_kept("b2", "a1").await;
    assert_eq!(n.note().await["title"], "Renamed");
}

#[tokio::test]
async fn one_edit_made_while_signed_out_survives_a_rename() {
    let n = Notes::at_r0("normal").await;
    let rename = json!({ "title": "Renamed", "updated_at": SAVED_AT });
    n.send(&n.a, patch(3, "notes", &n.id, rename), applied())
        .await;

    let op = n.backfill(1, "b1", "r0", EARLIER);
    n.send(&n.b, op.clone(), applied()).await;

    let check = async || {
        n.assert_text("b1").await;
        n.assert_no_copy().await;
        let note = n.note().await;
        assert_eq!(note["title"], "Renamed");
        assert_eq!(note["updated_at"], SAVED_AT);
        let log = n.h.log("notes", &n.id).await;
        assert_eq!(log.len(), 3);
        assert_eq!(log[2]["status"], "applied");
        assert_eq!(
            log[2]["changed"],
            json!({ "body": text_of("b1"), "body_rev": "b1", "body_base": "r0" })
        );
    };
    check().await;
    n.send(&n.b, op, applied()).await;
    check().await;
}

#[tokio::test]
async fn a_device_with_only_an_old_version_makes_no_copy() {
    let n = Notes::after_a1().await;
    n.a_saves(4, "a2", "a1").await;
    let newer = ignored("server copy is newer");
    n.send(&n.b, n.backfill(1, "r0", "", EARLIER), newer).await;

    n.assert_text("a2").await;
    n.assert_no_copy().await;
}

#[tokio::test]
async fn an_edit_without_a_base_makes_a_copy() {
    let n = Notes::after_a1().await;
    let mut data = save("b1", "r0");
    data.as_object_mut().unwrap().remove("body_base");
    n.b_sends(1, data, ignored(KEPT)).await;

    n.assert_kept("b1", "a1").await;
}

#[tokio::test]
async fn an_edit_of_a_deleted_note_makes_no_copy() {
    let n = Notes::after_a1().await;
    n.send(&n.a, soft_delete(4, "notes", &n.id), applied())
        .await;
    n.b_sends(1, save("b1", "r0"), applied()).await;

    n.assert_no_copy().await;
    assert_eq!(n.note().await["deleted_at"], DELETED_AT);
}

#[tokio::test]
async fn a_later_save_reaches_the_copy_after_the_original_was_deleted() {
    let n = Notes::after_a1().await;
    n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
    n.send(&n.a, soft_delete(4, "notes", &n.id), applied())
        .await;

    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;

    n.assert_kept("b2", "a1").await;
    assert_eq!(n.note().await["deleted_at"], DELETED_AT);
    assert_eq!(n.only_copy().await["deleted_at"], Value::Null);

    // An op that would also delete or undelete the note changes nothing in that.
    let undelete = json!({ "title": "From B", "deleted_at": null });
    let b3 = with(save("b3", "b2"), undelete);
    n.b_sends(3, b3.clone(), applied()).await;
    let delete = json!({ "deleted_at": LATER });
    n.b_sends(4, with(save("b4", "b3"), delete), applied())
        .await;
    n.assert_kept("b4", "a1").await;
    assert!(!n.note().await["deleted_at"].is_null());

    // Sent again, the first of them is answered from the log.
    let newer = json!({ "title": "Newer", "updated_at": LATER });
    n.send(&n.a, patch(5, "notes", &n.id, newer), applied())
        .await;
    n.b_sends(3, b3, applied()).await;
    assert_eq!(n.note().await["title"], "Newer");
    n.assert_kept("b4", "a1").await;
}

/// B's `b1` became the copy C, then A deleted the note and edited C to `c1`.
/// Returns C's id.
async fn after_the_copy_moved_on(n: &Notes) -> String {
    n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
    n.send(&n.a, soft_delete(4, "notes", &n.id), applied())
        .await;
    let copy = format!("{}:conflict:b1", n.id);
    n.send(&n.a, patch(5, "notes", &copy, save("c1", "b1")), applied())
        .await;
    copy
}

/// The texts of everybody's live notes among the note, its copies and theirs.
async fn visible_texts(n: &Notes) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT body_rev FROM notes WHERE starts_with(id, $1) AND deleted_at IS NULL ORDER BY id",
    )
    .bind(&n.id)
    .fetch_all(&n.h.pool)
    .await
    .expect("reading the live notes")
}

#[tokio::test]
async fn a_later_save_is_kept_when_the_copy_moved_on_too() {
    let n = Notes::after_a1().await;
    let copy = after_the_copy_moved_on(&n).await;

    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;

    assert_eq!(visible_texts(&n).await, ["c1", "b2"]);
    let second = format!("{copy}:conflict:b2");
    let row = n.h.row("notes", &second).await.expect("the second copy");
    assert_eq!(row["conflict_of"], copy);
    assert_eq!(row["body"], text_of("b2"));
    assert_eq!(row["client_id"], n.client);
    assert_eq!(n.note().await["body_rev"], "a1", "the deleted note is left");

    // Sent again, it changes nothing; the next saves continue the new copy.
    n.b_sends(3, save("b2", "b1"), ignored(KEPT)).await;
    assert_eq!(visible_texts(&n).await, ["c1", "b2"]);
    for (op_id, rev, base) in [(4, "b3", "b2"), (5, "b4", "b3"), (6, "b3", "b2")] {
        n.b_sends(op_id, save(rev, base), ignored(KEPT)).await;
    }
    n.b_sends(7, save("b2", "b1"), ignored(KEPT)).await;
    assert_eq!(visible_texts(&n).await, ["c1", "b4"]);
}

#[tokio::test]
async fn a_later_save_after_both_were_deleted_makes_no_copy() {
    let n = Notes::after_a1().await;
    let copy = after_the_copy_moved_on(&n).await;
    n.send(&n.a, soft_delete(6, "notes", &copy), applied())
        .await;

    n.b_sends(2, save("b2", "b1"), applied()).await;

    assert_eq!(visible_texts(&n).await, Vec::<String>::new());
    assert_eq!(n.only_copy().await["body_rev"], "c1");
    assert_eq!(n.note().await["deleted_at"], DELETED_AT);
}

/// The op's own `deleted_at` is about the note, which is deleted already.
#[tokio::test]
async fn a_copy_of_a_copy_is_visible_though_its_op_deletes_the_note() {
    let n = Notes::after_a1().await;
    after_the_copy_moved_on(&n).await;

    let delete = json!({ "deleted_at": LATER });
    n.b_sends(2, with(save("b2", "b1"), delete), applied())
        .await;

    assert_eq!(visible_texts(&n).await, ["c1", "b2"]);
}

/// C was edited to `c1` while the note was live, so `b2` became a second copy
/// of the note, E. A then deletes the note, and maybe E.
#[tokio::test]
async fn a_text_kept_in_another_copy_is_not_copied_again() {
    for e_is_deleted in [false, true] {
        let n = Notes::after_a1().await;
        let copy = |rev: &str| format!("{}:conflict:{rev}", n.id);
        n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
        let edit = patch(4, "notes", &copy("b1"), save("c1", "b1"));
        n.send(&n.a, edit, applied()).await;
        n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;
        n.send(&n.a, soft_delete(5, "notes", &n.id), applied())
            .await;
        let mut visible = vec!["c1", "b2"];
        if e_is_deleted {
            n.send(&n.a, soft_delete(6, "notes", &copy("b2")), applied())
                .await;
            visible.pop();
        }
        assert_eq!(visible_texts(&n).await, visible);

        n.b_sends(3, save("b2", "b1"), ignored(KEPT)).await;

        assert_eq!(visible_texts(&n).await, visible);
    }
}

#[tokio::test]
async fn a_restored_note_still_continues_the_copy_of_its_copy() {
    let n = Notes::after_a1().await;
    after_the_copy_moved_on(&n).await;
    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;
    let restore = patch(6, "notes", &n.id, json!({ "deleted_at": null }));
    n.send(&n.a, with_metadata(restore, "restore"), applied())
        .await;

    n.b_sends(3, save("b3", "b2"), ignored(KEPT)).await;

    assert_eq!(visible_texts(&n).await, ["a1", "c1", "b3"]);
}

/// The note was in no client or project; its copy was moved to a client. B
/// moved the note to a project: both at once would be no place at all.
#[tokio::test]
async fn a_move_on_top_of_a_moved_copy_is_not_refused() {
    let n = Notes::at_r0("normal").await;
    let nowhere = json!({ "client_id": null });
    n.send(&n.a, patch(3, "notes", &n.id, nowhere), applied())
        .await;
    n.a_saves(10, "a1", "r0").await;
    let copy = after_the_copy_moved_on(&n).await;
    let moved = patch(6, "notes", &copy, json!({ "client_id": n.client }));
    n.send(&n.a, moved, applied()).await;

    let project = json!({ "project_id": n.a.project });
    n.b_sends(2, with(save("b2", "b1"), project), applied())
        .await;

    assert_eq!(visible_texts(&n).await, ["c1", "b2"]);
    let second = format!("{copy}:conflict:b2");
    let row = n.h.row("notes", &second).await.expect("the second copy");
    assert_eq!(row["client_id"], n.client);
    assert_eq!(row["project_id"], Value::Null);
    assert_eq!(n.note().await["project_id"], n.a.project);
}

#[tokio::test]
async fn of_two_copies_the_one_still_at_the_base_is_continued() {
    let n = Notes::after_a1().await;
    after_the_copy_moved_on(&n).await;
    let later_id = format!("{}:conflict:z", n.id);
    let mut twin = put(6, "notes", &later_id, n.whole("b1", "r0"));
    twin["data"]["conflict_of"] = json!(n.id);
    n.send(&n.a, twin, applied()).await;

    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;

    assert_eq!(visible_texts(&n).await, ["c1", "b2"]);
    let row = n.h.row("notes", &later_id).await.unwrap();
    assert_eq!(row["body_rev"], "b2");
}

/// The copy moved on from `b1` to `b2`; a device that was signed out still
/// holds it at `b1`.
#[tokio::test]
async fn an_old_version_of_a_copy_makes_no_copy() {
    let mut n = Notes::after_a1().await;
    n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;
    n.id = n.only_copy().await["id"].as_str().unwrap().to_string();

    let op = n.backfill(5, "b1", "r0", EARLIER);
    n.send(&n.a, op, ignored("server copy is newer")).await;

    n.assert_text("b2").await;
    n.assert_no_copy().await;
}

/// The log is searched by revision through an index, whose entries have a
/// limited size.
#[tokio::test]
async fn a_very_long_revision_can_be_stored() {
    let n = Notes::after_a1().await;
    let long: String = (0..400).map(|_| new_id("rev")).collect();
    n.b_sends(1, save(&long, "a1"), applied()).await;

    n.assert_text(&long).await;
}

#[tokio::test]
async fn an_op_that_deletes_the_note_makes_no_copy() {
    let n = Notes::after_a1().await;
    let data = with(save("b1", "r0"), json!({ "deleted_at": DELETED_AT }));
    n.b_sends(1, data, applied()).await;

    n.assert_no_copy().await;
    assert_eq!(n.note().await["deleted_at"], DELETED_AT);
}

#[tokio::test]
async fn a_deleted_copy_is_not_written_again() {
    let n = Notes::after_a1().await;
    n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
    let first = format!("{}:conflict:b1", n.id);
    n.send(&n.a, soft_delete(4, "notes", &first), applied())
        .await;

    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;

    let copies = n.copies().await;
    assert_eq!(copies.len(), 2, "b2 gets a copy of its own: {copies:?}");
    assert_eq!(copies[0]["body_rev"], "b1");
    assert_eq!(copies[1]["body_rev"], "b2");
    assert_eq!(copies[1]["deleted_at"], Value::Null);
}

impl Notes {
    /// B moved the note to `project`, which is deleted or under something
    /// deleted, and saved `b1`: first in a back-fill the server ignores as
    /// older, then in a patch that deletes the note. Both leave one visible
    /// copy where the note was.
    async fn assert_copy_stays_behind(&self, project: &str) {
        let moved = json!({ "client_id": null, "project_id": project });
        let mut old = self.backfill(1, "b1", "r0", EARLIER);
        old["data"] = with(old["data"].take(), moved.clone());
        self.send(&self.b, old, ignored("server copy is newer"))
            .await;
        self.assert_kept("b1", "a1").await;
        assert_eq!(self.note().await["deleted_at"], Value::Null);

        let data = with(save("c1", "r0"), moved);
        self.b_sends(2, data, applied()).await;
        let note = self.note().await;
        assert_eq!(note["project_id"], project);
        assert_eq!(note["deleted_at"], DELETED_AT, "the note goes with it");

        let copies = self.copies().await;
        assert_eq!(copies.len(), 2, "{copies:?}");
        for (copy, rev) in copies.iter().zip(["b1", "c1"]) {
            assert_eq!(copy["body"], text_of(rev));
            assert_eq!(copy["deleted_at"], Value::Null);
            assert_eq!(copy["workspace_id"], self.a.workspace);
            assert_eq!(copy["client_id"], self.client);
            assert_eq!(copy["project_id"], Value::Null);
        }
    }
}

#[tokio::test]
async fn a_copy_whose_new_project_was_deleted_stays_where_the_note_was() {
    let n = Notes::after_a1().await;
    let project = new_id("project");
    let made = project_put(4, &project, &n.a.workspace, None);
    n.send(&n.a, made, applied()).await;
    n.send(&n.a, soft_delete(5, "projects", &project), applied())
        .await;

    n.assert_copy_stays_behind(&project).await;
}

/// The project itself was restored, so only its client is deleted.
#[tokio::test]
async fn a_copy_whose_new_projects_client_was_deleted_stays_where_the_note_was() {
    let n = Notes::after_a1().await;
    let (client, project) = (new_id("client"), new_id("project"));
    let restored = patch(7, "projects", &project, json!({ "deleted_at": null }));
    for op in [
        client_put(4, &client, &n.a.workspace),
        project_put(5, &project, &n.a.workspace, Some(&client)),
        soft_delete(6, "clients", &client),
        with_metadata(restored, "restore"),
    ] {
        n.send(&n.a, op, applied()).await;
    }
    let project_row = n.h.row("projects", &project).await.unwrap();
    assert_eq!(project_row["deleted_at"], Value::Null);

    n.assert_copy_stays_behind(&project).await;
}

#[tokio::test]
async fn a_copy_whose_new_project_is_missing_stays_where_the_note_was() {
    let n = Notes::after_a1().await;
    let mut op = n.backfill(1, "b2", "b1", EARLIER);
    op["data"]["client_id"] = Value::Null;
    op["data"]["project_id"] = json!("gone");
    n.send(&n.b, op, ignored("server copy is newer")).await;

    n.assert_kept("b2", "a1").await;
    let copy = n.only_copy().await;
    assert_eq!(copy["workspace_id"], n.a.workspace);
    assert_eq!(copy["client_id"], n.client);
    assert_eq!(copy["project_id"], Value::Null);
    assert_eq!(copy["deleted_at"], Value::Null);
}

#[tokio::test]
async fn a_refused_op_leaves_no_copy() {
    let n = Notes::after_a1().await;
    let moved = json!({ "client_id": null, "project_id": "gone" });
    let data = with(save("b1", "r0"), moved);
    n.b_sends(1, data, refused(409, "its parent is missing"))
        .await;

    n.assert_text("a1").await;
    n.assert_no_copy().await;
    let copy = format!("{}:conflict:b1", n.id);
    assert_eq!(n.h.log("notes", &copy).await, Vec::<Value>::new());
}

#[tokio::test]
async fn another_users_copy_is_never_written() {
    let n = Notes::after_a1().await;
    let stranger = n.h.device(&unique_user_id("note-stranger"), "c");
    let taken = format!("{}:conflict:b1", n.id);
    // The id B's copy would get, and a copy B's next save would continue.
    let mut foreign = note_put(1, &taken, &stranger.workspace, None, None);
    foreign["data"]["conflict_of"] = json!(n.id);
    foreign["data"]["body_rev"] = json!("b1");
    n.send(&stranger, foreign, applied()).await;
    let before = n.h.row("notes", &taken).await;

    let anothers = refused(403, "the row belongs to another user");
    n.b_sends(1, save("b1", "r0"), anothers).await;
    n.assert_no_copy().await;
    n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;

    n.assert_kept("b2", "a1").await;
    assert_eq!(n.h.row("notes", &taken).await, before);
}

#[tokio::test]
async fn a_refused_edit_sent_again_is_not_taken_for_saved() {
    let n = Notes::at_r0("encrypted").await;
    let sealed = |rev: &str, base: &str| with(save(rev, base), json!({ "body": envelope() }));
    let not_encrypted = refused(400, "an encrypted note's body must be encrypted");
    n.b_sends(1, save("b1", "r0"), not_encrypted).await;
    n.send(
        &n.a,
        patch(3, "notes", &n.id, sealed("a1", "r0")),
        applied(),
    )
    .await;

    n.b_sends(2, sealed("b1", "r0"), ignored(KEPT)).await;

    assert_eq!(n.note().await["body_rev"], "a1");
    let copy = n.only_copy().await;
    assert_eq!(copy["body_rev"], "b1");
    assert_eq!(copy["type"], "encrypted");
    assert_eq!(copy["body"], envelope(), "moved, not changed");
}

#[tokio::test]
async fn an_edit_that_came_before_its_note_is_not_taken_for_saved() {
    let mut n = Notes::after_a1().await;
    n.id = new_id("late-note");
    n.b_sends(1, save("b1", "r0"), ignored("no such row")).await;
    let note = put(4, "notes", &n.id, n.whole("a1", "r0"));
    n.send(&n.a, note, applied()).await;

    n.b_sends(2, save("b1", "r0"), ignored(KEPT)).await;

    n.assert_kept("b1", "a1").await;
}

/// Another note's copy must not count as this note's: `_` in an id is a
/// letter like any other.
#[tokio::test]
async fn an_id_is_never_a_pattern() {
    let mut n = Notes::after_a1().await;
    let stem = new_id("note");
    for id in [format!("{stem}Xz"), format!("{stem}_z")] {
        n.id = id;
        let note = put(10, "notes", &n.id, n.whole("a1", "r0"));
        n.send(&n.a, note, applied()).await;
        n.b_sends(1, save("b1", "r0"), ignored(KEPT)).await;
        n.b_sends(2, save("b2", "b1"), ignored(KEPT)).await;
        n.assert_kept("b2", "a1").await;
    }
}

#[tokio::test]
async fn a_note_deleted_for_good_is_not_found_again_in_its_log() {
    let n = Notes::after_a1().await;
    let mut gone = delete(1, "notes", &n.id);
    gone["data"] = save("b1", "r0");
    n.send(&n.b, gone, applied()).await;
    let note = put(4, "notes", &n.id, n.whole("a1", "r0"));
    n.send(&n.a, note, applied()).await;

    n.b_sends(2, save("b1", "r0"), ignored(KEPT)).await;

    n.assert_kept("b1", "a1").await;
}

/// Returns once `count` backends wait, directly or behind one another, for
/// a lock `conn` holds.
async fn wait_for_waiters(conn: &mut sqlx::PgConnection, count: i64) {
    let waited = async {
        loop {
            // Inside a transaction Postgres shows the same list of backends
            // again and again unless it is told to look anew.
            sqlx::query("SELECT pg_stat_clear_snapshot()")
                .execute(&mut *conn)
                .await
                .expect("clearing the snapshot");
            let waiting: i64 = sqlx::query_scalar(
                "WITH RECURSIVE waiting(pid) AS ( \
                   SELECT pid FROM pg_stat_activity \
                   WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid)) \
                   UNION \
                   SELECT a.pid FROM pg_stat_activity a \
                   JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid)) \
                 ) SELECT count(*) FROM waiting",
            )
            .fetch_one(&mut *conn)
            .await
            .expect("counting the waiting backends");
            if waiting >= count {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(30), waited)
        .await
        .unwrap_or_else(|_| panic!("{count} uploads never waited at once"));
}

/// Both uploads are inside their transactions at once: the test holds the
/// workspace's row, which each needs for its new note, and lets go of it
/// only when Postgres says that both are waiting.
#[tokio::test]
async fn two_uploads_of_one_new_note_cannot_change_its_type() {
    let h = Harness::start().await;
    let user = unique_user_id("note-race");
    let (a, b) = (h.device(&user, "a"), h.device(&user, "b"));
    h.seed_fixture_parents(&a).await;
    let mut locker = sqlx::PgConnection::connect(&database_url())
        .await
        .expect("connecting the locking connection");

    for order in [["encrypted", "normal"], ["normal", "encrypted"]] {
        let id = new_id("note");
        let op = |note_type: &str| {
            let body = match note_type {
                "encrypted" => envelope(),
                _ => "PLAIN-CANARY".to_string(),
            };
            let mut op = note_put(1, &id, &a.workspace, None, None);
            op["data"]["type"] = json!(note_type);
            op["data"]["body"] = json!(body);
            json!([op])
        };
        let mut tx = locker.begin().await.expect("a transaction");
        sqlx::query("SELECT 1 FROM workspaces WHERE id = $1 FOR UPDATE")
            .bind(&a.workspace)
            .execute(&mut *tx)
            .await
            .expect("locking the workspace");

        let first_waits = tokio::sync::Notify::new();
        let (first, second, ()) = tokio::join!(
            h.upload_ok(&a, op(order[0])),
            async {
                first_waits.notified().await;
                h.upload_ok(&b, op(order[1])).await
            },
            async {
                wait_for_waiters(&mut tx, 1).await;
                first_waits.notify_one();
                wait_for_waiters(&mut tx, 2).await;
                tx.rollback().await.expect("releasing the workspace");
            }
        );

        assert_eq!(first, [applied()], "{order:?}");
        assert_eq!(
            second,
            [refused(409, "a note's type is fixed")],
            "{order:?}"
        );
        assert_eq!(h.row("notes", &id).await.unwrap()["type"], order[0]);
        let log = h.log("notes", &id).await;
        assert_eq!(log.len(), 2);
        let readable = log.iter().any(|row| row.to_string().contains("CANARY"));
        assert_eq!(readable, order[0] == "normal", "{log:?}");
    }
}
