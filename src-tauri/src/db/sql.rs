//! Binding for the statements built with `sea_query`.
//!
//! Most SQL in this crate is plain text, and stays that way. The builder is
//! for the few statements whose shape is only known at runtime: which columns
//! an edit changed, which synced table a sync query runs over.
//!
//! `sea-query-rusqlite` does this binding upstream, but it depends on its own
//! rusqlite, and two `libsqlite3-sys` versions cannot link into one binary
//! (`links = "sqlite3"`). This is the part of it this crate needs.
//!
//! Every table and column name handed to the builder is a `&'static str` from
//! this crate's source or from schema.sql, never user input; every value is
//! bound.

use rusqlite::types::Value as SqlValue;
use sea_query::{QueryStatementWriter, SqliteQueryBuilder, Value};

/// Render `statement` for SQLite, with its values converted for rusqlite.
/// Pass the values on with `rusqlite::params_from_iter`.
pub(crate) fn build(
    statement: &impl QueryStatementWriter,
) -> Result<(String, Vec<SqlValue>), String> {
    let (sql, values) = statement.build(SqliteQueryBuilder);
    let params = values
        .into_iter()
        .map(to_sqlite)
        .collect::<Result<Vec<_>, _>>()?;
    Ok((sql, params))
}

/// The variants this crate's columns actually hold. Anything else is refused
/// rather than guessed at, so a new value type fails loudly at the call that
/// introduced it.
fn to_sqlite(value: Value) -> Result<SqlValue, String> {
    Ok(match value {
        Value::Bool(v) => v.map_or(SqlValue::Null, |b| SqlValue::Integer(i64::from(b))),
        Value::Int(v) => v.map_or(SqlValue::Null, |n| SqlValue::Integer(i64::from(n))),
        Value::BigInt(v) => v.map_or(SqlValue::Null, SqlValue::Integer),
        Value::Double(v) => v.map_or(SqlValue::Null, SqlValue::Real),
        Value::String(v) => v.map_or(SqlValue::Null, SqlValue::Text),
        other => return Err(format!("no SQLite binding for {other:?}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    use rusqlite::Connection;
    use sea_query::{Expr, ExprTrait, Query};

    #[test]
    fn every_supported_variant_converts() {
        let cases = [
            (Value::from("a"), SqlValue::Text("a".into())),
            (Value::from(7i64), SqlValue::Integer(7)),
            (Value::from(7i32), SqlValue::Integer(7)),
            (Value::from(1.5f64), SqlValue::Real(1.5)),
            (Value::from(true), SqlValue::Integer(1)),
            (Value::from(false), SqlValue::Integer(0)),
        ];
        for (value, expected) in cases {
            assert_eq!(to_sqlite(value.clone()).unwrap(), expected, "{value:?}");
        }
    }

    #[test]
    fn a_none_of_every_supported_variant_is_null() {
        let cases = [
            Value::from(None::<String>),
            Value::from(None::<i64>),
            Value::from(None::<i32>),
            Value::from(None::<f64>),
            Value::from(None::<bool>),
        ];
        for value in cases {
            assert_eq!(
                to_sqlite(value.clone()).unwrap(),
                SqlValue::Null,
                "{value:?}"
            );
        }
    }

    #[test]
    fn an_unsupported_variant_is_refused() {
        let err = to_sqlite(Value::from('x')).unwrap_err();
        assert!(err.contains("Char"), "{err}");
    }

    /// The values must reach SQLite in the order the placeholders appear, and
    /// each as the type it was given — a text column written with an integer
    /// would still compare unequal to the text the app reads back.
    #[test]
    fn a_built_statement_binds_its_values_in_order() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE t (id TEXT PRIMARY KEY, name TEXT, n INTEGER, r REAL, note TEXT);
             INSERT INTO t VALUES ('a', 'old', 0, 0, 'kept');
             INSERT INTO t VALUES ('b', 'other', 0, 0, 'kept');",
        )
        .unwrap();
        let mut update = Query::update();
        update
            .table("t")
            .value("name", "new")
            .value("n", 42i64)
            .value("r", 2.5f64)
            .value("note", None::<String>)
            .and_where(Expr::col("id").eq("a"));
        let (sql, params) = build(&update).unwrap();

        let changed = conn
            .execute(&sql, rusqlite::params_from_iter(params))
            .unwrap();

        assert_eq!(changed, 1);
        let row: (String, String, i64, f64, Option<String>) = conn
            .query_row(
                "SELECT typeof(name), name, n, r, note FROM t WHERE id = 'a'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(row, ("text".into(), "new".into(), 42, 2.5, None));
        let untouched: String = conn
            .query_row("SELECT name FROM t WHERE id = 'b'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(untouched, "other");
    }
}
