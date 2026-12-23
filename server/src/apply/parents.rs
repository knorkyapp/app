//! A row must not point at a parent this user does not have.
//!
//! The mirrored tables carry no `REFERENCES` (see `0001_tables.sql`), so
//! nothing in Postgres stops a child whose parent never arrived — its insert
//! refused, say, or never uploaded. Kept, such a child is an orphan on the
//! server, and every device that downloads it fails its own deferred
//! foreign-key check when the checkpoint commits. So a PUT, or a PATCH that
//! names one of these columns, whose non-null foreign key points at no row of
//! this user's is rejected `409` instead: the device withdraws the refused
//! insert and records it (`sync_rejections`), and nothing orphaned is stored.
//!
//! A parent that exists but is soft-deleted is not missing: rule 4
//! (`rules.rs`) writes the child deleted under it. Ops in one batch apply in
//! order, so a parent PUT earlier in the same batch counts as existing.

//!
//! The same holds the other way round: a DELETE that leaves a row naming what
//! it deleted is refused too ([`still_named`]). What goes or moves with a
//! deleted row is `cascade.rs`'s; this catches whatever that forgot.

use sqlx::{AssertSqlSafe, PgConnection};

use super::validate::{OpKind, TypedValue, ValidOp};

/// Why the op is refused. The desktop shows it in its not-saved list.
pub const MISSING_PARENT: &str = "its parent is missing";

/// Why a DELETE is refused: a row that names the deleted one is still there.
pub const STILL_NAMED: &str = "other rows still belong to it";

/// `(table, foreign-key column, parent table)` for every foreign key the
/// app's own schema declares.
const FOREIGN_KEYS: [(&str, &str, &str); 23] = [
    ("clients", "workspace_id", "workspaces"),
    ("client_goals", "client_id", "clients"),
    ("projects", "workspace_id", "workspaces"),
    ("projects", "client_id", "clients"),
    ("tasks", "project_id", "projects"),
    ("tasks", "parent_id", "tasks"),
    ("time_entries", "task_id", "tasks"),
    ("task_links", "task_id", "tasks"),
    ("tags", "workspace_id", "workspaces"),
    ("task_tags", "task_id", "tasks"),
    ("task_tags", "tag_id", "tags"),
    ("task_fields", "workspace_id", "workspaces"),
    ("task_fields", "client_id", "clients"),
    ("task_fields", "project_id", "projects"),
    ("task_field_values", "task_id", "tasks"),
    ("task_field_values", "field_id", "task_fields"),
    ("saved_views", "workspace_id", "workspaces"),
    ("invoice_exports", "client_id", "clients"),
    ("agent_work", "task_id", "tasks"),
    ("agent_work", "project_id", "projects"),
    ("notes", "workspace_id", "workspaces"),
    ("notes", "client_id", "clients"),
    ("notes", "project_id", "projects"),
];

/// [`MISSING_PARENT`] when one of the foreign keys `op` writes points at no
/// row of `user_id`'s; `None` otherwise, and always for a DELETE. A parent
/// is read `FOR SHARE`, so it cannot go away before the child is written.
pub async fn missing_parent(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
) -> Result<Option<&'static str>, sqlx::Error> {
    if op.kind == OpKind::Delete {
        return Ok(None);
    }
    for (_, column, parent) in FOREIGN_KEYS
        .iter()
        .filter(|(table, _, _)| *table == op.table)
    {
        let Some(id) = foreign_key(op, column) else {
            continue;
        };
        if !exists(conn, user_id, parent, id).await? {
            return Ok(Some(MISSING_PARENT));
        }
    }
    Ok(None)
}

/// Whether a row of `user_id`'s still names row `id` of `parent`, deleted
/// just before in this transaction. Soft-deleted rows count: devices download
/// them as well, and check their foreign keys too.
pub async fn still_named(
    conn: &mut PgConnection,
    user_id: &str,
    parent: &str,
    id: &str,
) -> Result<bool, sqlx::Error> {
    for (table, column, _) in FOREIGN_KEYS.iter().filter(|(_, _, p)| *p == parent) {
        // both are FOREIGN_KEYS' own names, never the request's
        let sql =
            format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE user_id = $1 AND {column} = $2)");
        let named: bool = sqlx::query_scalar(AssertSqlSafe(sql))
            .bind(user_id)
            .bind(id)
            .fetch_one(&mut *conn)
            .await?;
        if named {
            tracing::error!(table, column, parent, "a delete would leave a dangling row");
            return Ok(true);
        }
    }
    Ok(false)
}

/// The non-null value `op` writes into `column`, if it names it.
fn foreign_key<'a>(op: &'a ValidOp, column: &str) -> Option<&'a str> {
    op.values.iter().find_map(|(name, value)| match value {
        TypedValue::Text(Some(id)) if name == column => Some(id.as_str()),
        _ => None,
    })
}

async fn exists(
    conn: &mut PgConnection,
    user_id: &str,
    table: &str,
    id: &str,
) -> Result<bool, sqlx::Error> {
    // `table` is one of FOREIGN_KEYS' own names, never the request's.
    let sql = format!("SELECT 1 FROM {table} WHERE id = $1 AND user_id = $2 FOR SHARE");
    let found: Option<i32> = sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(id)
        .bind(user_id)
        .fetch_optional(&mut *conn)
        .await?;
    Ok(found.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn op(kind: OpKind, table: &'static str, values: Vec<(&str, TypedValue)>) -> ValidOp {
        ValidOp {
            kind,
            table,
            id: "r1".to_string(),
            values: values
                .into_iter()
                .map(|(c, v)| (c.to_string(), v))
                .collect(),
            metadata: None,
        }
    }

    #[test]
    fn only_a_non_null_text_value_is_a_foreign_key_to_check() {
        let set = op(
            OpKind::Put,
            "projects",
            vec![("client_id", TypedValue::Text(Some("c1".into())))],
        );
        let cleared = op(
            OpKind::Patch,
            "projects",
            vec![("client_id", TypedValue::Text(None))],
        );
        let unnamed = op(
            OpKind::Patch,
            "projects",
            vec![("name", TypedValue::Text(Some("x".into())))],
        );
        assert_eq!(foreign_key(&set, "client_id"), Some("c1"));
        assert_eq!(foreign_key(&cleared, "client_id"), None);
        assert_eq!(foreign_key(&unnamed, "client_id"), None);
    }

    /// `(table, column, parent)` of every `REFERENCES` in the schema the
    /// devices build their databases from.
    fn keys_in_schema(schema: &str) -> std::collections::BTreeSet<(String, String, String)> {
        let mut table = "";
        let mut keys = std::collections::BTreeSet::new();
        for line in schema.lines().map(str::trim) {
            if let Some(rest) = line.strip_prefix("CREATE TABLE IF NOT EXISTS ") {
                table = rest.split([' ', '(']).next().unwrap_or_default();
            }
            let Some((column, rest)) = line.split_once(" REFERENCES ") else {
                continue;
            };
            if line.starts_with("--") {
                continue;
            }
            let column = column.split_whitespace().next().unwrap_or_default();
            let parent = rest.split('(').next().unwrap_or_default().trim();
            keys.insert((table.into(), column.into(), parent.into()));
        }
        keys
    }

    #[test]
    fn the_list_is_the_devices_own_foreign_keys() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/storage/schema.sql");
        let schema = std::fs::read_to_string(path).expect("the app's schema");
        let listed: std::collections::BTreeSet<_> = FOREIGN_KEYS
            .iter()
            .map(|(t, c, p)| (t.to_string(), c.to_string(), p.to_string()))
            .collect();
        assert_eq!(listed, keys_in_schema(&schema));
    }

    #[test]
    fn every_table_with_a_parent_has_its_keys_listed() {
        let tables: std::collections::BTreeSet<&str> =
            FOREIGN_KEYS.iter().map(|(t, _, _)| *t).collect();
        for table in [
            "clients",
            "client_goals",
            "projects",
            "tasks",
            "time_entries",
            "task_links",
            "tags",
            "task_tags",
            "task_fields",
            "task_field_values",
            "saved_views",
            "invoice_exports",
            "agent_work",
            "notes",
        ] {
            assert!(tables.contains(table), "{table}");
        }
    }
}
