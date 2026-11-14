//! The Postgres mirror, the app's `schema.sql`, the `powersync` publication
//! and the sync rules must all agree on the same seventeen tables and columns.
//! Nothing at runtime checks this — these tests, plus the version-skew
//! guard below, are the check. The sync rules are also checked to send each
//! user only their own rows.

use std::collections::{HashMap, HashSet};

use sha2::{Digest, Sha256};
use sqlx::PgPool;

use sync_api::schema::{self, ColumnType, SYNCED_TABLES};

/// The app's canonical schema — the SQLite side of the mirror.
/// `CARGO_MANIFEST_DIR` is `server/`, so `..` reaches the repo root.
const APP_SCHEMA: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../src/storage/schema.sql"
));

/// The Postgres mirror and the app's schema.sql name the same columns.
/// A column in the app that Postgres lacks is rejected on every upload;
/// one in Postgres that the app lacks is fine only if it has a default.
#[sqlx::test(migrations = "./migrations")]
async fn postgres_mirrors_every_app_column(pool: PgPool) {
    let app_tables = parse_app_schema(APP_SCHEMA);
    let pg_columns = schema::load(&pool)
        .await
        .expect("schema::load reads information_schema");

    for table in SYNCED_TABLES {
        let app_columns = app_tables
            .get(table)
            .unwrap_or_else(|| panic!("{table} is missing from src/storage/schema.sql"));
        let pg_table_columns = pg_columns
            .get(table)
            .unwrap_or_else(|| panic!("{table} is missing from the Postgres mirror"));

        let app_names: HashSet<&String> = app_columns.keys().collect();
        let pg_names: HashSet<&String> = pg_table_columns.keys().collect();
        assert_eq!(
            app_names,
            pg_names,
            "{table}: app-only columns {:?}, postgres-only columns {:?}",
            app_names.difference(&pg_names).collect::<Vec<_>>(),
            pg_names.difference(&app_names).collect::<Vec<_>>(),
        );

        for (column, app_type) in app_columns {
            let pg_type = pg_table_columns[column];
            assert_eq!(
                *app_type, pg_type,
                "{table}.{column}: app type {app_type:?} does not match Postgres type {pg_type:?}"
            );
        }
    }
}

/// PowerSync replicates what the publication names and syncs what the rules
/// select. The service does not warn when they differ; this test does.
#[sqlx::test(migrations = "./migrations")]
async fn publication_rules_and_tables_name_the_same_seventeen(pool: PgPool) {
    let publication_tables: HashSet<String> = sqlx::query_scalar(
        "SELECT tablename FROM pg_publication_tables WHERE pubname = 'powersync'",
    )
    .fetch_all(&pool)
    .await
    .expect("pg_publication_tables query")
    .into_iter()
    .collect();

    let rule_tables = extract_from_tables(SYNC_CONFIG);

    let declared_tables: HashSet<String> = SYNCED_TABLES
        .iter()
        .map(|table| table.to_string())
        .collect();

    assert_eq!(
        publication_tables, declared_tables,
        "the `powersync` publication and schema::SYNCED_TABLES name different tables"
    );
    assert_eq!(
        rule_tables, declared_tables,
        "docker/powersync/sync-config.yaml and schema::SYNCED_TABLES name different tables"
    );
}

const SYNC_CONFIG: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../docker/powersync/sync-config.yaml"
));

/// The sync rules are the only thing that decides which rows reach a device,
/// and PowerSync applies whatever they say. So every query must have exactly
/// the one shape that keeps a user to their own rows: a query without the
/// filter, with a changed one, or written any other way fails here.
#[test]
fn every_sync_rule_sends_only_the_signed_in_users_rows() {
    assert_eq!(unscoped_rule_lines(SYNC_CONFIG), Vec::<String>::new());
}

/// The check itself refuses what it must: a missing or weakened filter, a
/// query spread over lines, a table the server does not sync, and the legacy
/// bucket format with its own parameter queries.
#[test]
fn the_sync_rule_check_refuses_every_other_shape() {
    let refused = [
        "      - SELECT * FROM tasks",
        "      - SELECT * FROM tasks WHERE user_id = auth.user_id() OR true",
        "      - SELECT * FROM tasks WHERE workspace_id IN (SELECT id FROM workspaces)",
        "      - select * from tasks where user_id = auth.user_id()",
        "      - SELECT * FROM users WHERE user_id = auth.user_id()",
        "      - >\n        SELECT * FROM tasks\n        WHERE user_id = auth.user_id()",
        "bucket_definitions:\n  all:\n    parameters: SELECT request.user_id() AS id",
        "    with:\n      mine: SELECT id FROM workspaces WHERE user_id = auth.user_id()",
    ];
    for yaml in refused {
        assert!(
            !unscoped_rule_lines(yaml).is_empty(),
            "the check let this through:\n{yaml}"
        );
    }
    let comment = "# SELECT * FROM tasks without a filter, in a comment";
    assert!(unscoped_rule_lines(comment).is_empty());
}

/// The lines of the sync rules that are not, exactly,
/// `- SELECT * FROM <synced table> WHERE user_id = auth.user_id()`, among
/// those that could select rows at all. Comments are ignored.
fn unscoped_rule_lines(yaml: &str) -> Vec<String> {
    const RISKY: [&str; 7] = [
        "select",
        "from",
        "where",
        "auth.",
        "with:",
        "parameters",
        "bucket_definitions",
    ];
    yaml.lines()
        .map(|line| line.split('#').next().unwrap_or("").trim())
        .filter(|line| {
            let lower = line.to_lowercase();
            RISKY.iter().any(|word| lower.contains(word)) || *line == "- >" || *line == "- |"
        })
        .filter(|line| {
            let table = line
                .strip_prefix("- SELECT * FROM ")
                .and_then(|rest| rest.strip_suffix(" WHERE user_id = auth.user_id()"));
            !table.is_some_and(|t| SYNCED_TABLES.contains(&t))
        })
        .map(str::to_string)
        .collect()
}

/// Every table name following a `FROM` in the sync rules' `SELECT` queries.
fn extract_from_tables(yaml: &str) -> HashSet<String> {
    let marker = "FROM ";
    let mut tables = HashSet::new();
    let mut cursor = 0usize;

    while let Some(relative) = yaml[cursor..].find(marker) {
        let start = cursor + relative + marker.len();
        let end = yaml[start..]
            .find(|c: char| !(c.is_alphanumeric() || c == '_'))
            .map(|offset| start + offset)
            .unwrap_or(yaml.len());
        tables.insert(yaml[start..end].to_string());
        cursor = end;
    }

    tables
}

/// Parses `CREATE TABLE IF NOT EXISTS <t> ( … );` blocks out of the app's
/// hand-written schema. A column is the first identifier of each line inside
/// the parentheses that is not a table-level constraint or a comment.
/// Skips the `sync_rejections` table (local-only, never synced to Postgres).
fn parse_app_schema(sql: &str) -> HashMap<String, HashMap<String, ColumnType>> {
    let marker = "CREATE TABLE IF NOT EXISTS ";
    let mut tables = HashMap::new();
    let mut cursor = 0usize;

    while let Some(relative) = sql[cursor..].find(marker) {
        let name_start = cursor + relative + marker.len();
        let name_end = sql[name_start..]
            .find(|c: char| c.is_whitespace() || c == '(')
            .map(|offset| name_start + offset)
            .expect("a table name is followed by whitespace or `(`");
        let table_name = sql[name_start..name_end].trim().to_string();

        // Skip sync_rejections — it's local-only and not synced to Postgres.
        if table_name == "sync_rejections" {
            cursor = name_end;
            continue;
        }

        let open_paren = sql[name_end..]
            .find('(')
            .map(|offset| name_end + offset)
            .expect("a table body opens with `(`");
        let body_start = open_paren + 1;
        // The closing `)` for the table body is always the first `)` that
        // starts its own line in this file — every inline `REFERENCES t(id)`
        // closes on the same line it opens on.
        let body_end = sql[body_start..]
            .find("\n)")
            .map(|offset| body_start + offset)
            .expect("a table body ends with a `)` on its own line");

        let columns = parse_columns(&sql[body_start..body_end]);
        tables.insert(table_name, columns);
        cursor = body_end;
    }

    tables
}

fn parse_columns(body: &str) -> HashMap<String, ColumnType> {
    let mut columns = HashMap::new();

    for line in body.lines() {
        let trimmed = line.trim().trim_end_matches(',');
        if trimmed.is_empty() || trimmed.starts_with("--") {
            continue;
        }

        let mut tokens = trimmed.split_whitespace();
        let Some(first) = tokens.next() else { continue };
        let is_table_level_constraint = matches!(
            first.to_ascii_uppercase().as_str(),
            "PRIMARY" | "UNIQUE" | "FOREIGN" | "CHECK" | "CONSTRAINT"
        );
        if is_table_level_constraint {
            continue;
        }

        // Skip _extra — it's a local-only column, never synced to Postgres.
        if first == "_extra" {
            continue;
        }

        if let Some(type_token) = tokens.next() {
            if let Some(column_type) = column_type_from_sqlite(type_token) {
                columns.insert(first.to_string(), column_type);
            }
        }
    }

    columns
}

fn column_type_from_sqlite(token: &str) -> Option<ColumnType> {
    match token.to_ascii_uppercase().as_str() {
        "TEXT" => Some(ColumnType::Text),
        "INTEGER" => Some(ColumnType::Integer),
        "REAL" => Some(ColumnType::Real),
        _ => None,
    }
}

// --- Version skew: the app's synced columns are pinned to the protocol ---
//
// PowerSync's protocol is schemaless — a column the client doesn't declare
// still arrives and lands in `_extra` (see "Version skew" in docs/sync.md). The
// server-side guard against a *newer* app talking to an *older* server is
// `X-Sync-Protocol`: an op naming a column the server doesn't know is
// rejected per-op with `400`, not the batch, so nothing forces a human to
// notice that a whole class of writes now silently fails and gets dropped by
// the client as "handled". The fingerprint below is that notice: it changes
// whenever a synced column is added, renamed or removed, and is pinned to
// the protocol number both sides currently agree on. A schema change that
// doesn't also update this pin (and, in the real world, bump the protocol)
// fails the build here instead of shipping quietly.

/// The server's own accepted protocol string — parsed from source rather
/// than imported, so this test also catches the constant moving or being
/// renamed without the parser being updated to match.
const SERVER_SOURCE: &str =
    include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/routes/upload.rs"));

/// The desktop connector's protocol constant, read the same way. There is no
/// shared crate between `server/` and `src-tauri/` (different dependency
/// graphs on purpose: the server has no SQLite and no Tauri), so the only way to
/// keep the two numbers from drifting apart is to compare their source text
/// directly, here.
const CLIENT_SOURCE: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../src-tauri/src/sync/http.rs"
));

/// At protocol 5, this is the sorted, hex-SHA-256-hashed
/// `table:column` list of every synced column (the same surface
/// `postgres_mirrors_every_app_column` checks) — see
/// `column_fingerprint`. Bumping `PROTOCOL_VERSION`/`PROTOCOL` for an
/// unrelated reason does not need this updated; adding, renaming or
/// removing a synced column does.
const EXPECTED_PROTOCOL: &str = "14";
const EXPECTED_COLUMN_FINGERPRINT: &str =
    "ab27c8eb06f1e476700b74acf7ace8b8a1afdaa7a2bff79c044d2a405568b5b7";

/// The sorted `table:column` pairs across the seventeen synced tables, hashed —
/// changes whenever a synced column is added, renamed or removed, and only
/// then (column *type* changes are caught by `postgres_mirrors_every_app_column`
/// instead, and don't need a protocol bump on their own).
fn column_fingerprint(app_tables: &HashMap<String, HashMap<String, ColumnType>>) -> String {
    let mut pairs: Vec<String> = SYNCED_TABLES
        .iter()
        .flat_map(|&table| {
            app_tables.get(table).into_iter().flat_map(move |columns| {
                columns
                    .keys()
                    .map(move |column| format!("{table}:{column}"))
            })
        })
        .collect();
    pairs.sort();

    let mut hasher = Sha256::new();
    for pair in &pairs {
        hasher.update(pair.as_bytes());
        hasher.update(b"\n");
    }
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The text between the first `start` and the following `end` in `source`,
/// trimmed — good enough to pull a `pub const NAME: TYPE = VALUE;` out of a
/// small, known source file without a real parser.
fn extract(source: &str, start: &str, end: &str) -> String {
    let after = source
        .split_once(start)
        .unwrap_or_else(|| panic!("{start:?} not found in the source"))
        .1;
    after
        .split_once(end)
        .unwrap_or_else(|| panic!("{end:?} not found after {start:?}"))
        .0
        .trim()
        .to_string()
}

fn server_protocol_version() -> String {
    extract(SERVER_SOURCE, "pub const PROTOCOL_VERSION: &str = \"", "\"")
}

fn client_protocol_version() -> String {
    extract(CLIENT_SOURCE, "pub const PROTOCOL: u32 = ", ";")
}

/// A newer app that syncs a column the server has never heard of gets that
/// op rejected `400` — and only that op, because a failed operation must
/// not wedge the device (see "Rejected changes" in docs/sync.md) — so
/// nothing about the failure looks like an outage. The client still marks the transaction complete: from its side, a
/// per-op `400` and a per-op `409` look the same, "the server said no to
/// this one op", and the change is gone from the queue either way. The
/// version's own `426` upgrade gate is the only thing that would have caught
/// this, and only a `PROTOCOL_VERSION` bump on both sides raises it. This
/// test is the guard against forgetting that bump.
#[test]
fn synced_columns_are_pinned_to_the_protocol_both_sides_accept() {
    let app_tables = parse_app_schema(APP_SCHEMA);
    let fingerprint = column_fingerprint(&app_tables);
    let server_protocol = server_protocol_version();
    let client_protocol = client_protocol_version();

    assert_eq!(
        server_protocol, client_protocol,
        "server/src/routes/upload.rs's PROTOCOL_VERSION ({server_protocol}) and \
         src-tauri/src/sync/http.rs's PROTOCOL ({client_protocol}) must always be the same \
         number — a newer or older app talks to the server under exactly one protocol version."
    );

    assert_eq!(
        (server_protocol.as_str(), fingerprint.as_str()),
        (EXPECTED_PROTOCOL, EXPECTED_COLUMN_FINGERPRINT),
        "\n\nThe synced columns changed (or PROTOCOL_VERSION did) without updating this \
         test's pin.\n\nAdding, renaming or removing a synced column is a version-skew \
         change (see \"Version skew\" in docs/sync.md): an old server rejects that op per-op \
         with 400, and the client completes the transaction anyway, silently dropping the \
         change. To do this on purpose:\n\n\
         1. Bump PROTOCOL_VERSION in server/src/routes/upload.rs.\n\
         2. Bump PROTOCOL in src-tauri/src/sync/http.rs to the same number.\n\
         3. Update EXPECTED_PROTOCOL and EXPECTED_COLUMN_FINGERPRINT in this test \
         (server/tests/schema_consistency.rs) to the new protocol number and the \
         fingerprint this test just computed: {fingerprint:?}.\n"
    );
}
