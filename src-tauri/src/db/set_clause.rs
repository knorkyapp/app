//! The partial `UPDATE` every edit form saves through.

use rusqlite::Connection;
use sea_query::{Expr, ExprTrait, Query, Value};

/// Collects the columns whose value actually changed, so a save writes only
/// those.
///
/// A whole-row `UPDATE` is fine on one machine and wrong the moment two sync:
/// the object a form submits was loaded minutes ago, so writing all of it
/// overwrites whatever another device changed in the meantime with a stale
/// copy. Comparing against the *stored* row cannot help — it would see the
/// difference and write it. Only the caller knows which fields it edited, and
/// the baseline is how it says so.
pub(super) struct SetClause {
    changes: Vec<(&'static str, Value)>,
}

impl SetClause {
    pub(super) fn new() -> Self {
        Self {
            changes: Vec::new(),
        }
    }

    /// Record `column` only if `next` differs from what the caller loaded.
    pub(super) fn set<T>(&mut self, column: &'static str, next: T, baseline: T)
    where
        T: Into<Value> + PartialEq,
    {
        if next != baseline {
            self.changes.push((column, next.into()));
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.changes.is_empty()
    }

    /// Write the collected columns, plus `updated_at`. Returns the number of
    /// rows changed. Callers must check `is_empty` first: an empty clause must
    /// write nothing at all, not even the timestamp, or opening and closing a
    /// form would produce a sync upload every time.
    pub(super) fn apply(
        self,
        conn: &Connection,
        table: &'static str,
        id: &str,
        now: &str,
    ) -> Result<usize, String> {
        // Documented as the caller's job, and enforced here anyway: with no
        // columns the builder would still render `SET updated_at = ?`, a
        // timestamp-only write rather than the no-op the contract promises.
        if self.changes.is_empty() {
            return Ok(0);
        }
        // `&'static str` keeps `table` and the column names to literals in
        // this crate's source, never user input; every value is bound.
        let mut update = Query::update();
        update.table(table);
        for (column, value) in self.changes {
            update.value(column, value);
        }
        update
            .value("updated_at", now)
            .and_where(Expr::col("id").eq(id));
        let (sql, params) = super::sql::build(&update)?;
        conn.execute(&sql, rusqlite::params_from_iter(params))
            .map_err(|e| e.to_string())
    }
}
