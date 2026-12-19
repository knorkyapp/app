//! What the server refuses for a note, and what it never writes down.
//!
//! An encrypted note's text is encrypted on the device with the note's own
//! password; only its title is readable. This is the last line of defence
//! against a device that sends the text readable: such an op is refused, and
//! the change log keeps none of its text. A note's type is fixed when it is
//! created, so an encrypted note cannot be turned into a normal one either.
//! A note's pin and colour hold none of its text: the pin is 0 or 1 and the
//! colour one of a few names, so neither can carry text past these checks.

use serde_json::{Map, Value};

use super::note_envelope::is_envelope;
use super::validate::{OpKind, TypedValue, ValidOp};
use super::write::CurrentRow;

pub(super) const NOTES: &str = "notes";
const NORMAL: &str = "normal";
const ENCRYPTED: &str = "encrypted";

const UNKNOWN_TYPE: &str = "unknown note type";
const TYPE_FIXED: &str = "a note's type is fixed";
const NOT_ENCRYPTED: &str = "an encrypted note's body must be encrypted";
const NO_REVISION: &str = "a note's body needs its revision";
const NO_BODY: &str = "a note's revision needs its body";
const UNKNOWN_COLOR: &str = "unknown note colour";
const BAD_PIN: &str = "a note is pinned (1) or not (0)";

/// The colours a note's card can have, as the app names them (`NOTE_COLORS`
/// in `src/domain/notes.ts`). A note without one has none (`NULL`).
const COLORS: [&str; 10] = [
    "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "gray",
];

/// The columns of a note that hold none of its text. A list of what may be
/// kept, not of what must go: a column the server does not know could hold
/// text under another name.
const COLUMNS_WITHOUT_TEXT: [&str; 13] = [
    "workspace_id",
    "client_id",
    "project_id",
    "type",
    "body_rev",
    "body_base",
    "note_date",
    "conflict_of",
    "created_at",
    "updated_at",
    "deleted_at",
    "pinned",
    "color",
];

/// Why the op is refused, as code and reason, or `None`. Asked before the
/// conflict rules, so an op they would ignore is checked too.
pub fn refusal(op: &ValidOp, current: Option<&CurrentRow>) -> Option<(u16, &'static str)> {
    if op.table != NOTES || op.kind == OpKind::Delete {
        return None;
    }
    let stored = current
        .and_then(|row| row.get("type"))
        .and_then(Value::as_str);
    let wanted = sent(op, "type");
    // A new note must name its type: without one nobody can tell whether its
    // text had to be encrypted.
    let creates = op.kind == OpKind::Put && current.is_none();
    if (creates || wanted.is_some()) && !matches!(wanted, Some(Some(NORMAL | ENCRYPTED))) {
        return Some((400, UNKNOWN_TYPE));
    }
    let wanted = wanted.flatten();
    if stored.is_some() && wanted.is_some() && wanted != stored {
        return Some((409, TYPE_FIXED));
    }
    if sent(op, "color")
        .flatten()
        .is_some_and(|color| !COLORS.contains(&color))
    {
        return Some((400, UNKNOWN_COLOR));
    }
    if sent_integer(op, "pinned").is_some_and(|pin| !matches!(pin, Some(0 | 1))) {
        return Some((400, BAD_PIN));
    }
    let Some(body) = sent(op, "body") else {
        // A revision alone would give the stored text another name, and a save
        // on top of that name would overwrite the text unseen.
        let relabels = ["body_rev", "body_base"]
            .iter()
            .any(|column| sent(op, column).is_some());
        return relabels.then_some((400, NO_BODY));
    };
    if stored.or(wanted) == Some(ENCRYPTED) && !body.is_some_and(is_envelope) {
        return Some((400, NOT_ENCRYPTED));
    }
    if sent(op, "body_rev").flatten().is_none() {
        return Some((400, NO_REVISION));
    }
    None
}

/// `data` as the change log may keep it when nobody checked its text, or when
/// the op was refused: a note's without its title, its body and anything the
/// server does not know or would never store; any other table's unchanged.
pub fn loggable(table: &str, data: &Value) -> Value {
    if table != NOTES {
        return data.clone();
    }
    let kept: Map<String, Value> = data
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(column, value)| {
            COLUMNS_WITHOUT_TEXT.contains(&column.as_str()) && is_harmless(column, value)
        })
        .map(|(column, value)| (column.clone(), value.clone()))
        .collect();
    Value::Object(kept)
}

/// Whether a column without text holds a value of its own kind: an object or
/// an unknown type could carry text into the log.
fn is_harmless(column: &str, value: &Value) -> bool {
    match (column, value) {
        ("pinned", Value::Number(pin)) => matches!(pin.as_i64(), Some(0 | 1)),
        ("pinned", _) => false,
        ("type", Value::String(text)) => matches!(text.as_str(), NORMAL | ENCRYPTED),
        ("color", Value::String(text)) => COLORS.contains(&text.as_str()),
        ("type", Value::Null) => false,
        (_, Value::String(_) | Value::Null) => true,
        _ => false,
    }
}

/// The text `op` sends for `column`: `None` when it does not name the
/// column, `Some(None)` when it sends `NULL`.
pub(super) fn sent<'a>(op: &'a ValidOp, column: &str) -> Option<Option<&'a str>> {
    op.values.iter().find_map(|(name, value)| match value {
        TypedValue::Text(text) if name == column => Some(text.as_deref()),
        _ => None,
    })
}

/// The whole number `op` sends for `column`: `None` when it does not name
/// the column, `Some(None)` when it sends `NULL`. Text where a number belongs
/// counts as no number at all.
fn sent_integer(op: &ValidOp, column: &str) -> Option<Option<i64>> {
    op.values
        .iter()
        .find(|(name, _)| name == column)
        .map(|(_, value)| match value {
            TypedValue::Integer(number) => *number,
            _ => None,
        })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn only_a_note_loses_its_text() {
        let data = json!({
            "type": "encrypted", "title": "t", "body": "b", "text": "x",
            "body_rev": "r1", "updated_at": "2026-09-01T10:00:00.000Z"
        });
        assert_eq!(
            loggable("notes", &data),
            json!({
                "type": "encrypted", "body_rev": "r1", "updated_at": "2026-09-01T10:00:00.000Z"
            })
        );
        assert_eq!(loggable("tasks", &data), data);
        assert_eq!(loggable("notes", &json!("text")), json!({}));
        assert_eq!(loggable("notes", &Value::Null), json!({}));
        assert_eq!(loggable("tasks", &Value::Null), Value::Null);
    }

    #[test]
    fn only_harmless_values_of_a_note_are_logged() {
        let data = json!({
            "type": "PLAIN-CANARY", "body_rev": { "text": "PLAIN-CANARY" },
            "body_base": ["PLAIN-CANARY"], "note_date": 5, "updated_at": true,
            "client_id": null, "project_id": "p1"
        });
        assert_eq!(
            loggable("notes", &data),
            json!({ "client_id": null, "project_id": "p1" })
        );
        for kept in ["normal", "encrypted"] {
            let data = json!({ "type": kept });
            assert_eq!(loggable("notes", &data), data);
        }
        assert_eq!(loggable("notes", &json!({ "type": null })), json!({}));
    }

    #[test]
    fn a_pin_and_a_known_colour_are_logged_and_nothing_else_in_them() {
        let data = json!({ "pinned": 1, "color": "yellow" });
        assert_eq!(loggable("notes", &data), data);
        assert_eq!(
            loggable("notes", &json!({ "pinned": 0, "color": null })),
            json!({ "pinned": 0, "color": null })
        );
        let data = json!({ "pinned": 7, "color": "PLAIN-CANARY" });
        assert_eq!(loggable("notes", &data), json!({}));
        let data = json!({ "pinned": "PLAIN-CANARY", "color": ["yellow"] });
        assert_eq!(loggable("notes", &data), json!({}));
    }
}
