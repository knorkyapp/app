//! Notes: list, read, create, change and delete them, as the app does
//! (`src/storage/sql/notes.ts`). The writes go through the [`Writer`], so
//! the upload's note rules (`apply/notes.rs`) and its conflict copies
//! (`apply/note_conflict.rs`) hold for them as for a device.
//!
//! An encrypted note's text is sealed on the device with the note's own
//! password, which never reaches the server. Its title, day and place can be
//! read and changed here; its text can be neither read nor changed, and the
//! note cannot be deleted from here: nobody could see what would be lost.

use chrono::Utc;
use serde_json::{json, Map, Value};
use sqlx::{PgConnection, PgExecutor, PgPool};

use super::args::{AppendNote, CreateNote, DeleteNote, GetNote, ListNotes, UpdateNote};
use super::catalog::workspace_for;
use super::channel::Channel;
use super::clock::{iso, new_id};
use super::error::OpError;
use super::writes::Writer;
use crate::capabilities::{enforce, Capabilities};
use crate::schema::Columns;

/// A title's length, as the app's `NOTE_TITLE_MAX`.
pub const TITLE_MAX_CHARS: usize = 200;
/// A note's text, as the app's `NOTE_TEXT_MAX_BYTES`.
pub const TEXT_MAX_BYTES: usize = 200 * 1024;
const LIST_DEFAULT: i64 = 50;
const LIST_MAX: i64 = 200;

const NORMAL: &str = "normal";
const ENCRYPTED: &str = "encrypted";

/// Why an encrypted note answers without its text.
pub const SEALED: &str = "This note is encrypted with its own password: its text can only be read and changed in the app.";
const SEALED_WRITE: &str =
    "This note is encrypted with its own password: its text can only be changed in the app.";
const NEEDS_BASE: &str = "Give base_rev with text: the text_rev get_note answered, so a newer change made in the app is never overwritten.";
const CHANGED: &str = "The note's text changed since it was read: read it again with get_note and make the change on top of the new text.";
const SEALED_DELETE: &str =
    "This note is encrypted: delete it in the app, where its text can be seen first.";

/// `title` trimmed, or refused when that leaves nothing or too much.
fn valid_title(title: &str) -> Result<String, OpError> {
    let title = title.trim();
    // counted as the app counts it (JavaScript's length: UTF-16 units)
    let chars = title.encode_utf16().count();
    if chars == 0 || chars > TITLE_MAX_CHARS {
        return Err(OpError::Refused(format!(
            "A note's title must be 1–{TITLE_MAX_CHARS} characters."
        )));
    }
    Ok(title.to_string())
}

/// A note's text, kept as given, or refused when too long.
fn valid_text(text: &str) -> Result<String, OpError> {
    if text.len() > TEXT_MAX_BYTES {
        return Err(OpError::Refused(format!(
            "A note's text must be at most {} KB.",
            TEXT_MAX_BYTES / 1024
        )));
    }
    Ok(text.to_string())
}

/// `day` as the day a note is about: a real day written YYYY-MM-DD.
fn valid_day(day: &str, field: &str) -> Result<String, OpError> {
    let day = day.trim();
    let real = day.len() == 10 && chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok();
    if !real {
        return Err(OpError::Refused(format!(
            "{field} must be a real day written YYYY-MM-DD, e.g. 2026-11-14."
        )));
    }
    Ok(day.to_string())
}

/// Refused when a note would belong to a client and a project at once.
fn one_place(client: Option<&str>, project: Option<&str>) -> Result<(), OpError> {
    if client.is_some() && project.is_some() {
        return Err(both_places());
    }
    Ok(())
}

fn both_places() -> OpError {
    OpError::Refused(
        "A note belongs to a client or to a project, not both: give one of client_id and project_id.".to_string(),
    )
}

/// The workspace of the client or the project a note is put on; `None`
/// when it is put on neither.
async fn workspace_of(
    conn: &mut PgConnection,
    user: &str,
    client: Option<&str>,
    project: Option<&str>,
) -> Result<Option<String>, OpError> {
    if let Some(project) = project {
        let row = sqlx::query!(
            r#"SELECT p.workspace_id, w.archived AS "archived?"
               FROM projects p
               LEFT JOIN workspaces w ON w.user_id = p.user_id AND w.id = p.workspace_id
               WHERE p.user_id = $1 AND p.id = $2 AND p.deleted_at IS NULL"#,
            user,
            project,
        )
        .fetch_optional(&mut *conn)
        .await?
        .ok_or(OpError::NotFound("project"))?;
        return open_workspace(row.workspace_id, row.archived.unwrap_or(0) != 0).map(Some);
    }
    if let Some(client) = client {
        let row = sqlx::query!(
            r#"SELECT c.workspace_id, w.archived AS "archived?"
               FROM clients c
               LEFT JOIN workspaces w ON w.user_id = c.user_id AND w.id = c.workspace_id
               WHERE c.user_id = $1 AND c.id = $2 AND c.deleted_at IS NULL"#,
            user,
            client,
        )
        .fetch_optional(&mut *conn)
        .await?
        .ok_or(OpError::NotFound("client"))?;
        return open_workspace(row.workspace_id, row.archived.unwrap_or(0) != 0).map(Some);
    }
    Ok(None)
}

/// The workspace, refused when archived, as `workspace_for` refuses one.
fn open_workspace(id: String, archived: bool) -> Result<String, OpError> {
    if archived {
        return Err(OpError::Refused(
            "That workspace is archived; unarchive it in the app first.".to_string(),
        ));
    }
    Ok(id)
}

/// The writer of a transaction that writes notes, holding the account's
/// lock whatever its plan: as for a device's upload of notes
/// (`routes/upload.rs`), whether two texts conflict is only safe to decide
/// for one writer at a time.
async fn note_writer<'c>(
    conn: &mut PgConnection,
    user: &str,
    channel: Channel,
    columns: &'c Columns,
    default: &Capabilities,
) -> Result<Writer<'c>, OpError> {
    let writer = Writer::open(conn, user, channel, columns, default).await?;
    enforce::take_lock(conn, user).await?;
    Ok(writer)
}

/// Which notes [`fetch`] reads.
#[derive(Default)]
struct Filter<'a> {
    id: Option<&'a str>,
    client: Option<&'a str>,
    project: Option<&'a str>,
    from: Option<String>,
    to: Option<String>,
    search: Option<&'a str>,
    limit: i64,
}

/// The caller's live notes `filter` names, newest day first, as the tools
/// answer with them; with their text when `with_text` (never an encrypted
/// note's).
async fn fetch<'e>(
    db: impl PgExecutor<'e>,
    user: &str,
    filter: Filter<'_>,
    with_text: bool,
) -> Result<Vec<Value>, OpError> {
    let rows = sqlx::query!(
        r#"SELECT n.id, n.workspace_id, n.client_id, n.project_id, n.type AS kind,
                  n.title, n.body, n.body_rev, n.note_date, n.conflict_of, n.created_at, n.updated_at,
                  c.name AS "client?", p.name AS "project?"
           FROM notes n
           LEFT JOIN clients c ON c.user_id = n.user_id AND c.id = n.client_id
           LEFT JOIN projects p ON p.user_id = n.user_id AND p.id = n.project_id
           WHERE n.user_id = $1 AND n.deleted_at IS NULL
             AND ($2::text IS NULL OR n.id = $2)
             AND ($3::text IS NULL OR n.client_id = $3)
             AND ($4::text IS NULL OR n.project_id = $4)
             AND ($5::text IS NULL OR n.note_date >= $5)
             AND ($6::text IS NULL OR n.note_date <= $6)
             AND ($7::text IS NULL
                  OR strpos(lower(n.title), lower($7)) > 0
                  OR (n.type = 'normal' AND strpos(lower(n.body), lower($7)) > 0))
           ORDER BY n.note_date DESC, n.created_at DESC, n.id DESC
           LIMIT $8"#,
        user,
        filter.id,
        filter.client,
        filter.project,
        filter.from,
        filter.to,
        filter.search,
        filter.limit,
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            // only a normal note's text is readable: a type this server does
            // not know may be sealed too
            let readable = r.kind == NORMAL;
            let encrypted = r.kind == ENCRYPTED;
            let mut note = json!({
                "id": r.id, "title": r.title, "type": r.kind, "encrypted": encrypted,
                "note_date": r.note_date, "workspace_id": r.workspace_id,
                "client_id": r.client_id, "client": r.client,
                "project_id": r.project_id, "project": r.project,
                "conflict_of": r.conflict_of,
                "created_at": r.created_at, "updated_at": r.updated_at,
            });
            if with_text {
                if readable {
                    note["text"] = json!(r.body);
                    note["text_rev"] = json!(r.body_rev);
                } else {
                    note["text"] = Value::Null;
                    note["why_no_text"] = json!(SEALED);
                }
            }
            note
        })
        .collect())
}

/// One live note of the caller, with its text unless it is encrypted.
async fn one(conn: &mut PgConnection, user: &str, id: &str) -> Result<Value, OpError> {
    let filter = Filter {
        id: Some(id),
        limit: 1,
        ..Filter::default()
    };
    let note = fetch(&mut *conn, user, filter, true)
        .await?
        .pop()
        .ok_or(OpError::NotFound("note"))?;
    Ok(json!({ "note": note }))
}

/// The caller's notes, newest day first, without their text.
pub async fn list(pool: &PgPool, user: &str, args: ListNotes) -> Result<Value, OpError> {
    let limit = args.limit.unwrap_or(LIST_DEFAULT);
    if !(1..=LIST_MAX).contains(&limit) {
        return Err(OpError::Refused(format!(
            "limit must be from 1 to {LIST_MAX}."
        )));
    }
    let search = args
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let filter = Filter {
        id: None,
        client: args.client_id.as_deref(),
        project: args.project_id.as_deref(),
        from: args
            .from
            .as_deref()
            .map(|d| valid_day(d, "from"))
            .transpose()?,
        to: args.to.as_deref().map(|d| valid_day(d, "to")).transpose()?,
        search,
        limit,
    };
    Ok(json!(fetch(pool, user, filter, false).await?))
}

/// One note with its text; an encrypted one says why it has none.
pub async fn get(pool: &PgPool, user: &str, args: GetNote) -> Result<Value, OpError> {
    let mut conn = pool.acquire().await?;
    one(&mut conn, user, &args.note_id).await
}

/// A new normal note. An encrypted one can only be made in the app, which
/// holds its password.
pub async fn create(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &CreateNote,
) -> Result<Value, OpError> {
    let title = valid_title(&args.title)?;
    let text = valid_text(args.text.as_deref().unwrap_or(""))?;
    let day = valid_day(&args.note_date, "note_date")?;
    let (client, project) = (args.client_id.as_deref(), args.project_id.as_deref());
    one_place(client, project)?;
    let mut tx = pool.begin().await?;
    let mut writer = note_writer(&mut tx, user, channel, columns, default).await?;
    let workspace = match workspace_of(&mut tx, user, client, project).await? {
        Some(ws) => ws,
        None => workspace_for(&mut *tx, user, args.workspace_id.as_deref()).await?,
    };
    let id = new_id();
    let now = iso(Utc::now());
    writer
        .put(
            &mut tx,
            "notes",
            &id,
            json!({"workspace_id": workspace, "client_id": client, "project_id": project,
                   "type": NORMAL, "title": title, "body": text,
                   "body_rev": new_id(), "body_base": null, "note_date": day,
                   "conflict_of": null, "created_at": now, "updated_at": now,
                   "deleted_at": null}),
        )
        .await?;
    let answer = one(&mut tx, user, &id).await?;
    tx.commit().await?;
    Ok(answer)
}

/// What a note is before a change: its type, text version and place.
struct Current {
    kind: String,
    body: String,
    body_rev: String,
    workspace_id: String,
    client_id: Option<String>,
    project_id: Option<String>,
}

async fn current(conn: &mut PgConnection, user: &str, id: &str) -> Result<Current, OpError> {
    let row = sqlx::query!(
        r#"SELECT type AS kind, body, body_rev, workspace_id, client_id, project_id
           FROM notes WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL"#,
        user,
        id,
    )
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(OpError::NotFound("note"))?;
    Ok(Current {
        kind: row.kind,
        body: row.body,
        body_rev: row.body_rev,
        workspace_id: row.workspace_id,
        client_id: row.client_id,
        project_id: row.project_id,
    })
}

/// The place a change puts a note in: a client given clears the project
/// and a project given the client, as the app's place picker does; `null`
/// takes the note off one.
fn new_place(
    now: &Current,
    client: Option<&Option<String>>,
    project: Option<&Option<String>>,
) -> Result<(Option<String>, Option<String>), OpError> {
    if let (Some(Some(_)), Some(Some(_))) = (client, project) {
        return Err(both_places());
    }
    let (mut c, mut p) = (now.client_id.clone(), now.project_id.clone());
    if let Some(given) = client {
        c = given.clone();
        if given.is_some() {
            p = None;
        }
    }
    if let Some(given) = project {
        p = given.clone();
        if given.is_some() {
            c = None;
        }
    }
    Ok((c, p))
}

/// Puts a new text into `set`, written on top of the stored one, and
/// answers its revision. Refused for a note that is not normal, and when
/// `base` is missing or not the stored version, so a change made in the app
/// since the text was read is never overwritten. The same text again
/// changes nothing: a new revision would make conflict copies of the
/// devices' offline edits.
fn text_change(
    now: &Current,
    text: String,
    base: Option<&str>,
    set: &mut Map<String, Value>,
) -> Result<Option<String>, OpError> {
    if now.kind != NORMAL {
        return Err(OpError::Refused(SEALED_WRITE.to_string()));
    }
    if text == now.body {
        return Ok(None);
    }
    let base = base.ok_or_else(|| OpError::Refused(NEEDS_BASE.to_string()))?;
    if base != now.body_rev {
        return Err(OpError::Refused(CHANGED.to_string()));
    }
    let rev = new_id();
    set.insert("body".into(), json!(text));
    set.insert("body_rev".into(), json!(rev));
    set.insert("body_base".into(), json!(now.body_rev));
    Ok(Some(rev))
}

/// `body` with `added` after it, starting on a new line.
fn appended(body: &str, added: &str) -> String {
    let gap = if body.is_empty() || body.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    format!("{body}{gap}{added}")
}

/// Refused when the update names nothing to change.
fn names_something(args: &UpdateNote) -> Result<(), OpError> {
    let nothing = args.title.is_none()
        && args.text.is_none()
        && args.note_date.is_none()
        && args.client_id.is_none()
        && args.project_id.is_none();
    if nothing {
        return Err(OpError::Refused(
            "Give title, text, note_date, client_id, project_id or several.".to_string(),
        ));
    }
    Ok(())
}

/// Changes the given fields of a live note of the caller. The text of an
/// encrypted note is refused; its title, day and place may change.
pub async fn update(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &UpdateNote,
) -> Result<Value, OpError> {
    names_something(args)?;
    let mut set = Map::new();
    if let Some(title) = &args.title {
        set.insert("title".into(), json!(valid_title(title)?));
    }
    if let Some(day) = &args.note_date {
        set.insert("note_date".into(), json!(valid_day(day, "note_date")?));
    }
    let text = args.text.as_deref().map(valid_text).transpose()?;
    let mut tx = pool.begin().await?;
    let mut writer = note_writer(&mut tx, user, channel, columns, default).await?;
    let now = current(&mut tx, user, &args.note_id).await?;
    let sent_rev = match text {
        Some(text) => text_change(&now, text, args.base_rev.as_deref(), &mut set)?,
        None => None,
    };
    if args.client_id.is_some() || args.project_id.is_some() {
        let (client, project) = new_place(&now, args.client_id.as_ref(), args.project_id.as_ref())?;
        let workspace = workspace_of(&mut tx, user, client.as_deref(), project.as_deref())
            .await?
            .unwrap_or_else(|| now.workspace_id.clone());
        set.insert("workspace_id".into(), json!(workspace));
        set.insert("client_id".into(), json!(client));
        set.insert("project_id".into(), json!(project));
    }
    set.insert("updated_at".into(), json!(iso(Utc::now())));
    writer
        .patch(&mut tx, "notes", &args.note_id, Value::Object(set))
        .await?;
    // The account's lock keeps any other writer out, so the text is the
    // one sent. Should it have gone to a conflict copy instead, nothing is
    // kept: the transaction ends without a commit.
    if let Some(rev) = sent_rev {
        if current(&mut tx, user, &args.note_id).await?.body_rev != rev {
            return Err(OpError::Refused(CHANGED.to_string()));
        }
    }
    let answer = one(&mut tx, user, &args.note_id).await?;
    tx.commit().await?;
    Ok(answer)
}

/// Adds text to the end of a live normal note of the caller. The caller
/// never sends the old text, so it cannot lose any of it, and needs no
/// `base_rev`: the account's lock keeps every other writer out between
/// reading the text and writing it.
pub async fn append(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &AppendNote,
) -> Result<Value, OpError> {
    if args.text.trim().is_empty() {
        return Err(OpError::Refused("Give the text to add.".to_string()));
    }
    let mut tx = pool.begin().await?;
    let mut writer = note_writer(&mut tx, user, channel, columns, default).await?;
    let now = current(&mut tx, user, &args.note_id).await?;
    let text = appended(&now.body, &args.text);
    let mut set = Map::new();
    // before the length: an encrypted note is refused for what it is
    text_change(&now, text.clone(), Some(&now.body_rev), &mut set)?;
    valid_text(&text)?;
    set.insert("updated_at".into(), json!(iso(Utc::now())));
    writer
        .patch(&mut tx, "notes", &args.note_id, Value::Object(set))
        .await?;
    let answer = one(&mut tx, user, &args.note_id).await?;
    tx.commit().await?;
    Ok(answer)
}

/// Deletes a live normal note of the caller, as the app does: it is gone
/// from every device. An encrypted note is refused.
pub async fn delete(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &DeleteNote,
) -> Result<Value, OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = note_writer(&mut tx, user, channel, columns, default).await?;
    let now = current(&mut tx, user, &args.note_id).await?;
    if now.kind != NORMAL {
        return Err(OpError::Refused(SEALED_DELETE.to_string()));
    }
    let at = iso(Utc::now());
    writer
        .patch(
            &mut tx,
            "notes",
            &args.note_id,
            json!({"deleted_at": at, "updated_at": at}),
        )
        .await?;
    tx.commit().await?;
    Ok(json!({"deleted": {"id": args.note_id}}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(client: Option<&str>, project: Option<&str>) -> Current {
        Current {
            kind: NORMAL.into(),
            body: "old".into(),
            body_rev: "r1".into(),
            workspace_id: "w1".into(),
            client_id: client.map(Into::into),
            project_id: project.map(Into::into),
        }
    }

    #[test]
    fn a_title_is_trimmed_and_one_to_two_hundred_characters() {
        assert_eq!(valid_title("  Call  ").unwrap(), "Call");
        assert!(valid_title("   ").is_err());
        assert!(valid_title(&"x".repeat(200)).is_ok());
        assert!(valid_title(&"x".repeat(201)).is_err());
    }

    #[test]
    fn a_text_is_at_most_two_hundred_kilobytes() {
        assert!(valid_text(&"x".repeat(TEXT_MAX_BYTES)).is_ok());
        assert!(valid_text(&"x".repeat(TEXT_MAX_BYTES + 1)).is_err());
        // bytes, not characters: ä is two
        assert!(valid_text(&"ä".repeat(TEXT_MAX_BYTES / 2 + 1)).is_err());
    }

    #[test]
    fn a_day_is_a_real_one() {
        assert_eq!(valid_day("2026-12-18", "note_date").unwrap(), "2026-12-18");
        assert!(valid_day("2026-02-30", "note_date").is_err());
        assert!(valid_day("18.12.2026", "note_date").is_err());
    }

    #[test]
    fn a_client_clears_the_project_and_a_project_the_client() {
        let on_project = at(None, Some("p1"));
        assert_eq!(
            new_place(&on_project, Some(&Some("c1".into())), None).unwrap(),
            (Some("c1".into()), None)
        );
        let on_client = at(Some("c1"), None);
        assert_eq!(
            new_place(&on_client, None, Some(&Some("p1".into()))).unwrap(),
            (None, Some("p1".into()))
        );
        assert_eq!(
            new_place(&on_client, Some(&None), None).unwrap(),
            (None, None)
        );
        assert!(new_place(
            &on_client,
            Some(&Some("c2".into())),
            Some(&Some("p1".into()))
        )
        .is_err());
    }

    #[test]
    fn an_update_naming_nothing_is_refused() {
        let nothing = UpdateNote {
            note_id: "n1".into(),
            title: None,
            text: None,
            base_rev: None,
            note_date: None,
            client_id: None,
            project_id: None,
        };
        assert!(names_something(&nothing).is_err());
    }

    #[test]
    fn a_new_text_needs_the_version_it_was_written_on() {
        let note = at(None, None);
        let mut set = Map::new();
        assert!(text_change(&note, "new".into(), None, &mut set).is_err());
        assert!(text_change(&note, "new".into(), Some("r0"), &mut set).is_err());
        assert!(set.is_empty());
        let rev = text_change(&note, "new".into(), Some("r1"), &mut set)
            .unwrap()
            .unwrap();
        assert_eq!(set["body_rev"], json!(rev));
        assert_eq!(set["body_base"], "r1");
    }

    #[test]
    fn the_same_text_again_changes_nothing() {
        let mut set = Map::new();
        let same = text_change(&at(None, None), "old".into(), None, &mut set).unwrap();
        assert_eq!(same, None);
        assert!(set.is_empty());
    }

    #[test]
    fn added_text_starts_on_a_new_line() {
        assert_eq!(appended("", "- new"), "- new");
        assert_eq!(appended("- old", "- new"), "- old\n- new");
        assert_eq!(appended("- old\n", "- new"), "- old\n- new");
        assert_eq!(appended("Old", "\nNew"), "Old\n\nNew");
    }

    #[test]
    fn only_a_normal_notes_text_changes() {
        let mut note = at(None, None);
        note.kind = "drawing".into();
        let mut set = Map::new();
        assert!(text_change(&note, "new".into(), Some("r1"), &mut set).is_err());
    }

    #[test]
    fn a_title_counts_as_the_app_counts_it() {
        // an emoji is two UTF-16 units, as in JavaScript
        assert!(valid_title(&"😀".repeat(100)).is_ok());
        assert!(valid_title(&"😀".repeat(101)).is_err());
    }
}
