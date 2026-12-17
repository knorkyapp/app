//! Turns an uploaded op into a [`ValidOp`]: the table and every column
//! checked against the schema read at startup, every value checked against
//! its column's type. Nothing here touches Postgres; anything it refuses is
//! the op's own fault and is rejected `400`.

use serde_json::{Map, Value};

use super::UploadOp;
use crate::schema::{ColumnType, Columns};

/// PUT, PATCH or DELETE — PowerSync's three `UpdateType`s.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpKind {
    Put,
    Patch,
    Delete,
}

impl OpKind {
    /// The name PowerSync and the change log use.
    pub fn as_str(self) -> &'static str {
        match self {
            OpKind::Put => "PUT",
            OpKind::Patch => "PATCH",
            OpKind::Delete => "DELETE",
        }
    }

    fn parse(op: &str) -> Option<OpKind> {
        match op {
            "PUT" => Some(OpKind::Put),
            "PATCH" => Some(OpKind::Patch),
            "DELETE" => Some(OpKind::Delete),
            _ => None,
        }
    }
}

/// A value checked against its column's type, ready to bind. `None` is SQL
/// `NULL`; whether the column accepts it is Postgres's call.
#[derive(Debug, Clone, PartialEq)]
pub enum TypedValue {
    Text(Option<String>),
    Integer(Option<i64>),
    Real(Option<f64>),
}

impl TypedValue {
    pub fn is_null(&self) -> bool {
        matches!(
            self,
            TypedValue::Text(None) | TypedValue::Integer(None) | TypedValue::Real(None)
        )
    }

    pub fn to_json(&self) -> Value {
        match self {
            TypedValue::Text(text) => Value::from(text.clone()),
            TypedValue::Integer(integer) => Value::from(*integer),
            TypedValue::Real(real) => Value::from(*real),
        }
    }
}

/// An op whose table, columns and values are all known to be well-formed.
/// `table` and every column name are the schema's own strings — safe to
/// place in SQL as identifiers.
#[derive(Debug, Clone)]
pub struct ValidOp {
    pub kind: OpKind,
    pub table: &'static str,
    pub id: String,
    /// The supplied columns, by column name. Empty for DELETE.
    pub values: Vec<(String, TypedValue)>,
    /// PowerSync's per-op metadata: `"backfill"`, `"restore"`, or absent.
    pub metadata: Option<String>,
}

impl ValidOp {
    /// The supplied columns as JSON, as a stored row holds them.
    pub fn values_as_json(&self) -> Map<String, Value> {
        self.values
            .iter()
            .map(|(column, value)| (column.clone(), value.to_json()))
            .collect()
    }
}

/// A reason the op is refused, for the `400` result and the log.
pub type Invalid = String;

pub fn validate(columns: &Columns, op: &UploadOp) -> Result<ValidOp, Invalid> {
    no_nul("the operation", &op.op)?;
    no_nul("the table name", &op.table)?;
    no_nul("the row id", &op.id)?;
    let kind = OpKind::parse(&op.op).ok_or_else(|| format!("unknown operation \"{}\"", op.op))?;
    let (&table, table_columns) = columns
        .get_key_value(op.table.as_str())
        .ok_or_else(|| format!("unknown table \"{}\"", op.table))?;
    if op.id.is_empty() {
        return Err("the row id is empty".to_string());
    }

    let values = match kind {
        OpKind::Delete => Vec::new(),
        OpKind::Put | OpKind::Patch => typed_values(table, table_columns, &op.data)?,
    };

    Ok(ValidOp {
        kind,
        table,
        id: op.id.clone(),
        values,
        metadata: op.metadata.as_str().map(str::to_string),
    })
}

fn typed_values(
    table: &str,
    table_columns: &std::collections::HashMap<String, ColumnType>,
    data: &Value,
) -> Result<Vec<(String, TypedValue)>, Invalid> {
    let data = as_object(data)?;
    data.iter()
        .map(|(column, value)| {
            if column == "id" {
                return Err("data must not name \"id\"; the row id is the op's own".to_string());
            }
            // The schema's own name from here on, never the request's string.
            let (column, column_type) = table_columns
                .get_key_value(column)
                .ok_or_else(|| format!("unknown column \"{column}\" on {table}"))?;
            if let Value::String(text) = value {
                no_nul(&format!("column \"{column}\""), text)?;
            }
            let typed = typed_value(*column_type, value).ok_or_else(|| {
                format!("column \"{column}\" expects {}", type_name(*column_type))
            })?;
            Ok((column.clone(), typed))
        })
        .collect()
}

/// Postgres cannot store a NUL character in `TEXT` (or in `JSONB`), so a
/// string holding one is refused here rather than failing in Postgres.
fn no_nul(what: &str, text: &str) -> Result<(), Invalid> {
    if text.contains('\0') {
        Err(format!(
            "{what} contains a NUL character, which cannot be stored"
        ))
    } else {
        Ok(())
    }
}

fn as_object(data: &Value) -> Result<&Map<String, Value>, Invalid> {
    data.as_object()
        .ok_or_else(|| "data must be an object of column values".to_string())
}

/// `value` as `column_type`, or `None` if it is the wrong shape. Strict: the
/// app writes booleans as `0`/`1` and timestamps as ISO strings, so a JSON
/// `true` or a numeric string is a bug worth refusing, not coercing.
fn typed_value(column_type: ColumnType, value: &Value) -> Option<TypedValue> {
    match (column_type, value) {
        (ColumnType::Text, Value::Null) => Some(TypedValue::Text(None)),
        (ColumnType::Integer, Value::Null) => Some(TypedValue::Integer(None)),
        (ColumnType::Real, Value::Null) => Some(TypedValue::Real(None)),
        (ColumnType::Text, Value::String(text)) => Some(TypedValue::Text(Some(text.clone()))),
        (ColumnType::Integer, Value::Number(number)) => {
            number.as_i64().map(|n| TypedValue::Integer(Some(n)))
        }
        (ColumnType::Real, Value::Number(number)) => {
            number.as_f64().map(|n| TypedValue::Real(Some(n)))
        }
        _ => None,
    }
}

fn type_name(column_type: ColumnType) -> &'static str {
    match column_type {
        ColumnType::Text => "a string",
        ColumnType::Integer => "an integer",
        ColumnType::Real => "a number",
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use serde_json::json;

    use super::*;

    fn columns() -> Columns {
        let tasks = HashMap::from([
            ("id".to_string(), ColumnType::Text),
            ("title".to_string(), ColumnType::Text),
            ("done".to_string(), ColumnType::Integer),
        ]);
        let clients = HashMap::from([("tax_rate_percentage".to_string(), ColumnType::Real)]);
        HashMap::from([("tasks", tasks), ("clients", clients)])
    }

    fn op(kind: &str, table: &str, data: Value) -> UploadOp {
        UploadOp {
            op_id: 1,
            op: kind.to_string(),
            table: table.to_string(),
            id: "row-1".to_string(),
            data,
            metadata: Value::Null,
        }
    }

    #[test]
    fn accepts_known_columns_with_matching_types_and_nulls() {
        let valid = validate(
            &columns(),
            &op("PATCH", "tasks", json!({ "title": null, "done": 1 })),
        )
        .unwrap();
        assert_eq!(valid.kind, OpKind::Patch);
        assert_eq!(valid.table, "tasks");
        assert_eq!(
            valid.values,
            vec![
                ("done".to_string(), TypedValue::Integer(Some(1))),
                ("title".to_string(), TypedValue::Text(None)),
            ]
        );
    }

    #[test]
    fn a_real_column_takes_integers_and_fractions() {
        let valid = validate(
            &columns(),
            &op("PUT", "clients", json!({ "tax_rate_percentage": 7 })),
        )
        .unwrap();
        assert_eq!(valid.values[0].1, TypedValue::Real(Some(7.0)));
        let valid = validate(
            &columns(),
            &op("PUT", "clients", json!({ "tax_rate_percentage": 7.5 })),
        )
        .unwrap();
        assert_eq!(valid.values[0].1, TypedValue::Real(Some(7.5)));
    }

    #[test]
    fn refuses_what_the_schema_does_not_know_or_the_wrong_shape() {
        let cases = [
            op("MERGE", "tasks", json!({})),
            op("PUT", "nope", json!({})),
            op("PATCH", "tasks", json!({ "nope": 1 })),
            op("PATCH", "tasks", json!({ "id": "other" })),
            op("PATCH", "tasks", json!({ "done": "1" })),
            op("PATCH", "tasks", json!({ "done": 1.5 })),
            op("PATCH", "tasks", json!({ "done": true })),
            op("PATCH", "tasks", json!({ "title": 5 })),
            op("PATCH", "tasks", json!("not an object")),
            op("PUT", "tasks", Value::Null),
            op("PATCH", "tasks", json!({ "title": "a\u{0}b" })),
            op("PATCH", "ta\u{0}sks", json!({})),
            op("PA\u{0}TCH", "tasks", json!({})),
        ];
        for case in cases {
            assert!(
                validate(&columns(), &case).is_err(),
                "{case:?} should be refused"
            );
        }
    }

    #[test]
    fn a_delete_ignores_its_data_and_an_empty_id_is_refused() {
        let valid = validate(&columns(), &op("DELETE", "tasks", Value::Null)).unwrap();
        assert!(valid.values.is_empty());

        let mut empty_id = op("DELETE", "tasks", Value::Null);
        empty_id.id = String::new();
        assert!(validate(&columns(), &empty_id).is_err());

        let mut nul_id = op("DELETE", "tasks", Value::Null);
        nul_id.id = "row\u{0}1".to_string();
        assert!(validate(&columns(), &nul_id).unwrap_err().contains("NUL"));
    }
}
