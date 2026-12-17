//! The Postgres mirror's shape, read back from `information_schema` at
//! startup. Every write path checks table and column names against this
//! before touching Postgres — identifiers never come from the request.

use std::collections::HashMap;

use sqlx::PgPool;

/// The nineteen tables PowerSync replicates, in the app's own order
/// (`src/storage/schema.sql`).
pub const SYNCED_TABLES: [&str; 19] = [
    "workspaces",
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
    "breaks",
    "working_days",
    "agent_work",
    "account_settings",
    "dashboard_widgets",
    "notes",
];

/// A coarse type class, enough to reject a value of the wrong shape. Postgres
/// distinguishes many numeric types; the app only ever writes text, integers
/// or floats (see the SQLite -> Postgres mapping in the migrations).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnType {
    Text,
    Integer,
    Real,
}

/// `table -> column -> type`, excluding `user_id` and `server_updated_at`:
/// both are stamped by the service, never supplied by the client, so they are
/// not part of the surface a PUT/PATCH can name.
pub type Columns = HashMap<&'static str, HashMap<String, ColumnType>>;

/// Loads the current shape of the nineteen synced tables from
/// `information_schema.columns`. Run once at startup; the schema does not
/// change while the service is running.
pub async fn load(pool: &PgPool) -> Result<Columns, sqlx::Error> {
    let mut columns: Columns = SYNCED_TABLES
        .iter()
        .map(|&table| (table, HashMap::new()))
        .collect();

    // `information_schema` columns are domains over `name`/`text` that
    // Postgres reports as nullable; none of these three is ever NULL.
    let rows = sqlx::query!(
        r#"
        SELECT table_name AS "table_name!: String",
               column_name AS "column_name!: String",
               data_type AS "data_type!: String"
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = ANY($1)
          AND column_name NOT IN ('user_id', 'server_updated_at')
        "#,
        &SYNCED_TABLES[..] as &[&str],
    )
    .fetch_all(pool)
    .await?;

    for row in rows {
        let (table_name, column_name, data_type) = (row.table_name, row.column_name, row.data_type);

        let Some(&table) = SYNCED_TABLES.iter().find(|&&t| t == table_name) else {
            continue;
        };
        let Some(column_type) = column_type_from_pg(&data_type) else {
            continue;
        };

        columns
            .entry(table)
            .or_default()
            .insert(column_name, column_type);
    }

    Ok(columns)
}

fn column_type_from_pg(data_type: &str) -> Option<ColumnType> {
    match data_type {
        "text" | "character varying" => Some(ColumnType::Text),
        "bigint" | "integer" | "smallint" => Some(ColumnType::Integer),
        "double precision" | "real" | "numeric" => Some(ColumnType::Real),
        _ => None,
    }
}
