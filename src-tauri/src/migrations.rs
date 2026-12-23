//! Versioned schema migrations.
//!
//! Re-running `schema.sql` on every open and patching drift with `ensure_*`
//! helpers converges a development database, but it cannot express a data
//! change, cannot be undone, and cannot tell whether a file is older or newer
//! than the binary that opened it. Sync turns that last one into a
//! correctness problem: two machines can hold databases written by two
//! different app versions.

use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior};

/// How the runner reports a failed or impossible migration.
///
/// `Release` asks for a report: with real migrations, moving the file aside
/// would lose the user's data. `Dev` told the user to move the file aside and
/// restart, the normal way to pick up a schema change before the baseline was
/// frozen. **Neither mode ever destroys data on its own.**
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    // Not constructed since the baseline was frozen; kept so the messages for
    // a development build stay one constant away.
    #[allow(dead_code)]
    Dev,
    Release,
}

/// Real migrations since the baseline was frozen into `0001_initial.sql`. See
/// "Schema migrations" in docs/sync.md.
pub const MIGRATION_MODE: Mode = Mode::Release;

/// The edition of the schema frozen into `0001_initial.sql`. **It never moves
/// again**: schema changes are new migrations now.
///
/// Before the freeze, migration 1 applied `schema.sql` as it stood and every
/// change bumped this number. A file built from an older edition is refused
/// at start, because no migration can bring it up to date.
pub const BASELINE_REVISION: i64 = 6;

/// The revision recorded in the file, or `None` on a file that predates the
/// mechanism (which can only be a developer's, since nothing has shipped).
pub fn stored_baseline(conn: &Connection) -> Result<Option<i64>, String> {
    if !table_exists(conn, "baseline_revision")? {
        return Ok(None);
    }
    conn.query_row("SELECT max(revision) FROM baseline_revision", [], |r| {
        r.get::<_, Option<i64>>(0)
    })
    .optional()
    .map_err(|e| e.to_string())
    .map(|outer| outer.flatten())
}

/// One step of one migration.
///
/// SQLite has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so a step that has
/// to look before it leaps is Rust, not SQL. New migrations should prefer
/// `Sql`; `Rust` exists for the baseline and for data transformations.
pub enum Step {
    Sql(&'static str),
    /// A Rust step. **The `&Connection` handed to it is the runner's open
    /// transaction, not a fresh connection: the function must not start one of
    /// its own.** SQLite rejects a nested `BEGIN` outright ("cannot start a
    /// transaction within a transaction"), which fails the migration, rolls it
    /// back, and leaves the file stuck at its old version — failing the same
    /// way on every launch afterwards.
    ///
    /// This is easy to get wrong because `fn(&Connection)` is exactly the
    /// signature of every transaction-opening helper in `db/`. A step that
    /// needs its own atomic unit must use `SAVEPOINT` / `RELEASE` (see
    /// `db::backfill_legacy_goals`), which nests and also works at the top
    /// level.
    Rust(fn(&Connection) -> Result<(), String>),
}

pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    /// Whether a build that stops before this migration can still open a file
    /// that has it. Decided by whoever writes the migration; see
    /// [`OlderBuilds`].
    pub older_builds: OlderBuilds,
    pub steps: &'static [Step],
}

/// What a migration means for builds that do not know it yet.
///
/// A file records the oldest schema version a build must understand to open
/// it (`schema_compat`, see [`compat_floor`]): the newest `Refused` migration
/// it has. A build older than the file but not older than that opens it as it
/// is, without migrating anything and without writing either table, and says
/// so (`db_schema_ahead`). One that is older still refuses the file.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum OlderBuilds {
    /// Older builds keep working on the file as it is: the migration only adds
    /// a table, a nullable column or one with a default, or an index. Sync
    /// copes: a server column an older build does not know lands in `_extra`
    /// (`sync::extra_columns` moves it back), rows of a table it does not know
    /// wait in `ps_untyped` (`sync::untyped`).
    CanOpen,
    /// Older builds must refuse the file: anything else, such as a rebuilt
    /// table, a renamed or dropped column, a new NOT NULL column without a
    /// default, or a column whose meaning changed. Every migration from
    /// before this existed counts as `Refused`.
    Refused,
}

/// Migration 1: the schema as it stood when it was frozen, and the edition stamp.
/// **`0001_initial.sql` never changes** (a test pins it): a new column is a new
/// migration, and `src/storage/schema.sql` changes with it — another test checks
/// that the migrations and `schema.sql` build the same tables.
static INITIAL: &[Step] = &[
    Step::Sql(include_str!("../migrations/0001_initial.sql")),
    Step::Rust(crate::db::stamp_baseline),
];

pub static MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "initial",
        older_builds: OlderBuilds::Refused,
        steps: INITIAL,
    },
    Migration {
        version: 2,
        name: "task_link_details_optional",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0002_task_link_details_optional.sql"
        ))],
    },
    Migration {
        version: 3,
        name: "breaks",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!("../migrations/0003_breaks.sql"))],
    },
    Migration {
        version: 4,
        name: "task_link_status",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0004_task_link_status.sql"
        ))],
    },
    Migration {
        version: 5,
        name: "task_links_many",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0005_task_links_many.sql"
        ))],
    },
    Migration {
        version: 6,
        name: "working_days",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0006_working_days.sql"
        ))],
    },
    Migration {
        version: 7,
        name: "working_day_minutes",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0007_working_day_minutes.sql"
        ))],
    },
    Migration {
        version: 8,
        name: "invoice_contacts",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0008_invoice_contacts.sql"
        ))],
    },
    Migration {
        version: 9,
        name: "task_fields",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0009_task_fields.sql"
        ))],
    },
    Migration {
        version: 10,
        name: "agent_work",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!("../migrations/0010_agent_work.sql"))],
    },
    Migration {
        version: 11,
        name: "account_settings",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0011_account_settings.sql"
        ))],
    },
    Migration {
        version: 12,
        name: "in_daily_total",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0012_in_daily_total.sql"
        ))],
    },
    Migration {
        version: 13,
        name: "task_types",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!("../migrations/0013_task_types.sql"))],
    },
    Migration {
        version: 14,
        name: "shared_issue_links",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0014_shared_issue_links.sql"
        ))],
    },
    Migration {
        version: 15,
        name: "task_field_scope",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0015_task_field_scope.sql"
        ))],
    },
    Migration {
        version: 16,
        name: "task_due_date",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0016_task_due_date.sql"
        ))],
    },
    Migration {
        version: 17,
        name: "dashboard_widgets",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0017_dashboard_widgets.sql"
        ))],
    },
    Migration {
        version: 18,
        name: "task_star_my_day",
        older_builds: OlderBuilds::Refused,
        steps: &[Step::Sql(include_str!(
            "../migrations/0018_task_star_my_day.sql"
        ))],
    },
    Migration {
        version: 19,
        name: "task_numbers",
        // A column added, nullable. An older build fills it into `_extra`
        // from sync, and `sync::extra_columns` moves it back.
        older_builds: OlderBuilds::CanOpen,
        steps: &[Step::Sql(include_str!(
            "../migrations/0019_task_numbers.sql"
        ))],
    },
    Migration {
        version: 20,
        name: "notes",
        // A new table. An older build keeps its synced rows in `ps_untyped`.
        older_builds: OlderBuilds::CanOpen,
        steps: &[Step::Sql(include_str!("../migrations/0020_notes.sql"))],
    },
    Migration {
        version: 21,
        name: "task_note",
        // A column added, nullable. An older build fills it into `_extra`
        // from sync, and `sync::extra_columns` moves it back.
        older_builds: OlderBuilds::CanOpen,
        steps: &[Step::Sql(include_str!("../migrations/0021_task_note.sql"))],
    },
    Migration {
        version: 22,
        name: "note_pin_color",
        // Two columns added, one defaulted and one nullable. An older build
        // fills them into `_extra` from sync, and `sync::extra_columns` moves
        // them back.
        older_builds: OlderBuilds::CanOpen,
        steps: &[Step::Sql(include_str!(
            "../migrations/0022_note_pin_color.sql"
        ))],
    },
    Migration {
        version: 23,
        name: "agent_working_until",
        // A column added, nullable. An older build fills it into `_extra`
        // from sync, and `sync::extra_columns` moves it back.
        older_builds: OlderBuilds::CanOpen,
        steps: &[Step::Sql(include_str!(
            "../migrations/0023_agent_working_until.sql"
        ))],
    },
];

/// The highest version in a list. Written once and shared with `run`, so the
/// app's idea of "latest" cannot drift from the runner's. `max` rather than
/// `last`, so a list that is accidentally out of order still reports the
/// version the file will actually end up at.
fn latest_in(list: &[Migration]) -> i64 {
    list.iter().map(|m| m.version).max().unwrap_or(0)
}

/// The newest schema version this build knows.
pub fn latest_version() -> i64 {
    latest_in(MIGRATIONS)
}

/// The version recorded in the file, read without writing to it. A file with no
/// `schema_version` table, or an empty one, is version 0 — which is also what a
/// brand-new file reports, and is exactly right: neither has had a migration
/// applied.
///
/// Deliberately read-only: the app may be pointed at any file the user picks,
/// and creating `schema_version` in it before we know we are going to migrate
/// would convert an unrelated SQLite database into a half-Knorky one. The table
/// is created by `run`, inside the transaction of the first migration to apply.
///
/// `max(version)` rather than the first row: a hand-edited or half-written file
/// can hold several rows, and the lowest one would re-run migrations the file
/// has already seen.
pub fn current_version(conn: &Connection) -> Result<i64, String> {
    let present = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .is_some();
    if !present {
        return Ok(0);
    }
    let v: Option<i64> = conn
        .query_row("SELECT max(version) FROM schema_version", [], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();
    Ok(v.unwrap_or(0))
}

/// Is a table present? A read-only probe, like `current_version`'s: this runs
/// before we know the file is ours, and creating anything here would convert an
/// unrelated SQLite database into a half-Knorky one.
fn table_exists(conn: &Connection, name: &str) -> Result<bool, String> {
    Ok(conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .is_some())
}

/// The oldest schema version a build must understand to open a file at
/// `version`: the newest migration up to it that older builds must refuse.
fn compat_floor(list: &[Migration], version: i64) -> i64 {
    list.iter()
        .filter(|m| m.version <= version && m.older_builds == OlderBuilds::Refused)
        .map(|m| m.version)
        .max()
        .unwrap_or(0)
}

/// The floor the file records, or `None` when it records none: a file from
/// before `schema_compat`, which every older build must refuse.
fn stored_compat_floor(conn: &Connection) -> Result<Option<i64>, String> {
    if !table_exists(conn, "schema_compat")? {
        return Ok(None);
    }
    conn.query_row("SELECT max(min_version) FROM schema_compat", [], |r| {
        r.get::<_, Option<i64>>(0)
    })
    .map_err(|e| e.to_string())
}

/// Record the file's floor, if the file is at `list`'s latest version and does
/// not already hold it. Under the write lock, like a migration: another
/// process may have moved the file on since.
fn stamp_compat_floor(conn: &Connection, list: &[Migration]) -> Result<(), String> {
    let latest = latest_in(list);
    if latest == 0 {
        return Ok(());
    }
    let floor = compat_floor(list, latest);
    if current_version(conn)? == latest && stored_compat_floor(conn)? == Some(floor) {
        return Ok(()); // the usual launch: nothing to write
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    if current_version(&tx)? != latest {
        return Ok(()); // a newer build got there first; its floor stands
    }
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_compat (min_version INTEGER NOT NULL);
         DELETE FROM schema_compat;",
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO schema_compat (min_version) VALUES (?1)",
        [floor],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// A file newer than this build: its version and the newest this build knows.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaAhead {
    pub file_version: i64,
    pub build_version: i64,
}

/// Whether the file at `path` is newer than this build, read without writing
/// to it. `None` for a file that is not, and for one that cannot be read.
pub fn schema_ahead(path: &std::path::Path) -> Option<SchemaAhead> {
    let conn =
        Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    let file_version = current_version(&conn).ok()?;
    let build_version = latest_version();
    (file_version > build_version).then_some(SchemaAhead {
        file_version,
        build_version,
    })
}

fn ensure_version_table(conn: &Connection) -> Result<(), String> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Apply every migration the file has not seen. Returns the version it ends at.
pub fn migrate(conn: &Connection) -> Result<i64, String> {
    // Refused here, before `run`, because by the time `run` has finished the
    // damage is done: a file holding Knorky tables from before versioned
    // migrations has no `schema_version` either, so `current_version` reports
    // 0, migration 1's `CREATE TABLE IF NOT EXISTS` no-ops against every
    // existing table, and the baseline stamp then certifies the old shape as
    // current. The file opens and fails later with "no such column"
    // mid-report — the exact failure this module exists to turn into a refusal.
    //
    // `clients` is the probe rather than the absence of `baseline_revision`
    // alone: a brand-new or empty file has neither table and MUST be allowed
    // through so migration 1 can create the schema and stamp it. Refusing on a
    // missing `baseline_revision` alone would refuse every first run.
    if table_exists(conn, "clients")? && !table_exists(conn, "baseline_revision")? {
        return Err(baseline_message(None));
    }

    let version = run(conn, MIGRATIONS)?;
    match stored_baseline(conn)? {
        // A file that predates the mechanism, or one built from an older
        // schema.sql. Both need the same cure: move the file aside and restart.
        None => return Err(baseline_message(None)),
        Some(found) if found != BASELINE_REVISION => return Err(baseline_message(Some(found))),
        Some(_) => {}
    }
    Ok(version)
}

/// The runner proper, taking its list as an argument so it can be tested
/// without the real migrations.
fn run(conn: &Connection, list: &[Migration]) -> Result<i64, String> {
    let latest = latest_in(list);
    // A read-only probe, outside any transaction: this decides only whether to
    // refuse, and refusing writes nothing, so nothing can race with it. Every
    // read that a *write* depends on is taken again below, under the lock.
    let probed = current_version(conn)?;

    if probed > latest {
        // A newer build wrote the file. Opened as it is if everything it did
        // since this build's version leaves older builds working; nothing is
        // migrated and nothing is written, so the newer build finds the file
        // as it left it.
        if stored_compat_floor(conn)?.is_some_and(|floor| floor <= latest) {
            log::warn!(
                "the database is at schema version {probed}, newer than this build's \
                 {latest}; opening it as it is, as the newer version allows"
            );
            return Ok(probed);
        }
        let tail = match MIGRATION_MODE {
            // Not "rebuild from Settings → Danger": this message is shown on a
            // screen that replaces the app shell, so Settings cannot be opened
            // from it, and Rebuild acts on a throwaway in-memory connection
            // rather than the file named on screen. Same cure as
            // `baseline_message` and `failure_message`.
            Mode::Dev => concat!(
                "It was written by a newer build. Your data has not been changed. \
                 Move the file shown below somewhere safe and start ",
                crate::identity::app_name!(),
                " again to begin with an empty database, or check out a newer revision."
            ),
            Mode::Release => concat!(
                "It was written by a newer version of ",
                crate::identity::app_name!(),
                ". Please update ",
                crate::identity::app_name!(),
                "."
            ),
        };
        return Err(format!(
            "This database is at schema version {probed}, but this build \
             understands version {latest}. {tail}"
        ));
    }

    for m in list.iter().filter(|m| m.version > probed) {
        // One transaction per migration: a failure leaves the file exactly as
        // it was, so the next launch retries instead of compounding the damage.
        //
        // IMMEDIATE, not the default DEFERRED: the write lock is taken by the
        // BEGIN itself, before the version is read below. Two Knorky processes
        // can share one file (`db::open` waits for the lock rather than
        // failing), and with a deferred transaction both would read the old
        // version and both apply the same migration — which for a data
        // migration means applying it twice.
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        ensure_version_table(&tx)?;
        // Re-read under the lock: the other process may have applied this very
        // migration between the probe above and this BEGIN.
        if current_version(&tx)? >= m.version {
            drop(tx); // rolls back; nothing was written
            continue;
        }
        for step in m.steps {
            let outcome = match step {
                Step::Sql(sql) => tx.execute_batch(sql).map_err(|e| e.to_string()),
                Step::Rust(f) => f(&tx),
            };
            outcome.map_err(|e| failure_message(m, &e))?;
        }
        // DELETE then INSERT rather than UPDATE: a hand-edited file may hold no
        // row at all, or several. This converges every shape on exactly one.
        tx.execute("DELETE FROM schema_version", [])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO schema_version (version) VALUES (?1)",
            [m.version],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    stamp_compat_floor(conn, list)?;

    Ok(latest)
}

/// Only a file from a development build can carry an edition other than the
/// frozen one, so the cure is the development cure in every mode: move the file
/// aside and start again.
fn baseline_message(found: Option<i64>) -> String {
    let current = BASELINE_REVISION;
    match found {
        Some(found) if found > current => format!(
            "This database was built from a newer edition of the schema \
             (edition {found}; this build knows edition {current}). Update {app}.",
            app = crate::identity::APP_NAME,
        ),
        // Not "rebuild from Settings → Danger": this message is shown on a screen
        // that replaces the app shell, so Settings is unreachable from it, and the
        // Rebuild button would act on a throwaway in-memory connection rather than
        // on the file named underneath. Same cure as `failure_message` and `run`.
        found => {
            let had = found.map_or("no edition at all".to_string(), |f| format!("edition {f}"));
            format!(
                "This database was built by a development version from an older \
                 edition of the schema ({had}; this build needs edition {current}). \
                 Your data has not been changed. It cannot be upgraded: move the \
                 file shown below somewhere safe and start {app} again to begin \
                 with an empty database.",
                app = crate::identity::APP_NAME,
            )
        }
    }
}

/// What the user reads when a migration fails. The transaction has already
/// rolled back by the time this is built, so "nothing was changed" is a
/// statement of fact, not a hope.
///
/// Logged in both modes, so a report has the log behind it. Dev's cure was to
/// move the database file aside and restart; Release must not suggest that —
/// it loses everything — so it names the migration and asks for a report.
fn failure_message(m: &Migration, cause: &str) -> String {
    let detail = format!(
        "{app} could not update its database. Update {:04} ({}) failed: {cause}.",
        m.version,
        m.name,
        app = crate::identity::APP_NAME,
    );
    log::error!("{detail}");
    match MIGRATION_MODE {
        Mode::Dev => {
            format!(
                "{detail} Your data has not been changed and the database was not \
                 opened. Before release the schema is not migrated: move the file \
                 shown below somewhere safe and start {app} again to begin with \
                 an empty database.",
                app = crate::identity::APP_NAME,
            )
        }
        Mode::Release => format!(
            "{detail} Your data has not been changed and the database was not \
             opened. Please report this message."
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    /// A migration list that exists only for these tests. The real list lives in
    /// `MIGRATIONS`; the runner must not care which list it is handed.
    static OK_STEPS: &[Step] = &[Step::Sql(
        "CREATE TABLE IF NOT EXISTS probe (id TEXT PRIMARY KEY)",
    )];
    static PROBE2_STEPS: &[Step] = &[Step::Sql(
        "CREATE TABLE IF NOT EXISTS probe2 (id TEXT PRIMARY KEY)",
    )];
    static PROBE3_STEPS: &[Step] = &[Step::Sql(
        "CREATE TABLE IF NOT EXISTS probe3 (id TEXT PRIMARY KEY)",
    )];

    fn fails(_conn: &Connection) -> Result<(), String> {
        Err("deliberate failure".into())
    }

    #[test]
    fn a_fresh_database_reports_version_zero() {
        let c = Connection::open_in_memory().unwrap();
        assert_eq!(current_version(&c).unwrap(), 0);
    }

    #[test]
    fn reading_the_version_does_not_write_to_the_file() {
        // Pointing Knorky at someone else's SQLite file must not stamp it as a
        // Knorky database just because the version was read.
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE somebody_elses (id TEXT PRIMARY KEY)")
            .unwrap();

        assert_eq!(current_version(&c).unwrap(), 0);

        assert!(
            !table_exists(&c, "schema_version"),
            "reading the version must not create the table"
        );
    }

    #[test]
    fn applying_a_migration_records_its_version_and_runs_its_steps() {
        let c = Connection::open_in_memory().unwrap();
        let list = [Migration {
            version: 1,
            name: "probe",
            older_builds: OlderBuilds::Refused,
            steps: OK_STEPS,
        }];

        assert_eq!(run(&c, &list).unwrap(), 1);
        assert_eq!(current_version(&c).unwrap(), 1);
        assert!(table_exists(&c, "probe"));
    }

    #[test]
    fn running_twice_is_a_no_op() {
        let c = Connection::open_in_memory().unwrap();
        let list = [Migration {
            version: 1,
            name: "probe",
            older_builds: OlderBuilds::Refused,
            steps: OK_STEPS,
        }];

        run(&c, &list).unwrap();
        // A second run must not re-execute the step. If it did, this DROP would
        // be undone and the table would exist again.
        c.execute("DROP TABLE probe", []).unwrap();
        assert_eq!(run(&c, &list).unwrap(), 1);
        assert!(!table_exists(&c, "probe"));
    }

    #[test]
    fn a_database_from_a_newer_version_is_refused_untouched() {
        let c = Connection::open_in_memory().unwrap();
        ensure_version_table(&c).unwrap();
        c.execute("INSERT INTO schema_version (version) VALUES (9)", [])
            .unwrap();
        let list = [Migration {
            version: 1,
            name: "probe",
            older_builds: OlderBuilds::Refused,
            steps: OK_STEPS,
        }];

        let err = run(&c, &list).unwrap_err();
        assert!(
            err.contains("schema version 9"),
            "message must name the file's version: {err}"
        );
        assert!(
            err.contains("understands version 1"),
            "message must name the app's version: {err}"
        );
        // Same pinned cure as `baseline_message` and `failure_message`: this
        // screen replaces the app shell, so a pointer at Settings -> Danger
        // would send the user somewhere they cannot reach.
        match MIGRATION_MODE {
            Mode::Dev => assert!(err.to_lowercase().contains("move the file"), "{err}"),
            Mode::Release => {}
        }
        assert!(!err.contains("Settings"), "{err}");
        assert!(!err.contains("Danger"), "{err}");
        assert_eq!(
            current_version(&c).unwrap(),
            9,
            "the file must be left alone"
        );
        assert!(!table_exists(&c, "probe"));
    }

    /// Versions 1 and 2 older builds must refuse, 3 they can open.
    fn compat_list() -> [Migration; 3] {
        [
            Migration {
                version: 1,
                name: "one",
                older_builds: OlderBuilds::Refused,
                steps: OK_STEPS,
            },
            Migration {
                version: 2,
                name: "two",
                older_builds: OlderBuilds::Refused,
                steps: PROBE2_STEPS,
            },
            Migration {
                version: 3,
                name: "three",
                older_builds: OlderBuilds::CanOpen,
                steps: PROBE3_STEPS,
            },
        ]
    }

    fn stored_floor(c: &Connection) -> Option<i64> {
        stored_compat_floor(c).unwrap()
    }

    #[test]
    fn the_floor_is_the_newest_migration_older_builds_must_refuse() {
        let list = compat_list();
        assert_eq!(compat_floor(&list, 1), 1);
        assert_eq!(compat_floor(&list, 2), 2);
        assert_eq!(compat_floor(&list, 3), 2);
    }

    #[test]
    fn migrating_records_the_floor() {
        let c = Connection::open_in_memory().unwrap();
        run(&c, &compat_list()).unwrap();
        assert_eq!(stored_floor(&c), Some(2));
    }

    #[test]
    fn an_older_build_opens_a_file_it_is_allowed_to_untouched() {
        let c = Connection::open_in_memory().unwrap();
        let list = compat_list();
        run(&c, &list).unwrap();

        // the build that stops at 2 opens the file at 3 as it is
        assert_eq!(run(&c, &list[..2]).unwrap(), 3);
        assert_eq!(current_version(&c).unwrap(), 3, "the version stays");
        assert_eq!(stored_floor(&c), Some(2), "the floor stays");
        // the one that stops at 1 must not
        let err = run(&c, &list[..1]).unwrap_err();
        assert!(err.contains("schema version 3"), "{err}");
    }

    #[test]
    fn a_newer_file_without_a_floor_is_refused() {
        // A file from before `schema_compat`: nothing says older builds may.
        let c = Connection::open_in_memory().unwrap();
        let list = compat_list();
        run(&c, &list).unwrap();
        c.execute("DROP TABLE schema_compat", []).unwrap();

        assert!(run(&c, &list[..2]).is_err());
    }

    #[test]
    fn a_file_migrated_before_the_floor_existed_gets_one() {
        let c = Connection::open_in_memory().unwrap();
        let list = compat_list();
        run(&c, &list).unwrap();
        c.execute("DROP TABLE schema_compat", []).unwrap();

        run(&c, &list).unwrap();
        assert_eq!(stored_floor(&c), Some(2));
    }

    #[test]
    fn only_column_and_table_additions_leave_older_builds_working() {
        // `CanOpen` is a promise about what the migration does. Pinned for the
        // ones that make it, so a change to one is looked at again.
        let can_open: Vec<i64> = MIGRATIONS
            .iter()
            .filter(|m| m.older_builds == OlderBuilds::CanOpen)
            .map(|m| m.version)
            .collect();
        assert_eq!(can_open, vec![19, 20, 21, 22, 23]);
    }

    #[test]
    fn schema_ahead_reports_a_newer_file_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("z.db");
        let c = Connection::open(&path).unwrap();
        run(&c, MIGRATIONS).unwrap();
        assert_eq!(schema_ahead(&path), None);

        c.execute("UPDATE schema_version SET version = version + 1", [])
            .unwrap();
        let latest = latest_version();
        assert_eq!(
            schema_ahead(&path),
            Some(SchemaAhead {
                file_version: latest + 1,
                build_version: latest,
            })
        );
        assert_eq!(schema_ahead(&dir.path().join("missing.db")), None);
    }

    #[test]
    fn a_failing_migration_rolls_back_and_leaves_the_version_alone() {
        let c = Connection::open_in_memory().unwrap();
        static STEPS: &[Step] = &[
            Step::Sql("CREATE TABLE half (id TEXT PRIMARY KEY)"),
            Step::Rust(fails),
        ];
        let list = [Migration {
            version: 1,
            name: "half_done",
            older_builds: OlderBuilds::Refused,
            steps: STEPS,
        }];

        let err = run(&c, &list).unwrap_err();
        assert!(
            err.contains("half_done"),
            "message must name the migration: {err}"
        );
        assert!(
            err.contains("0001"),
            "message must name the migration number: {err}"
        );
        assert!(
            !table_exists(&c, "half"),
            "the first step must have rolled back"
        );
        assert_eq!(current_version(&c).unwrap(), 0);
    }

    #[test]
    fn a_failing_migration_says_the_data_was_not_changed() {
        // The user is not a programmer: the message has to say what happened to
        // their data, in Dev as well as in Release.
        static STEPS: &[Step] = &[Step::Rust(fails)];
        let list = [Migration {
            version: 2,
            name: "broken",
            older_builds: OlderBuilds::Refused,
            steps: STEPS,
        }];
        let c = Connection::open_in_memory().unwrap();
        ensure_version_table(&c).unwrap();
        c.execute("INSERT INTO schema_version (version) VALUES (1)", [])
            .unwrap();

        let err = run(&c, &list).unwrap_err();

        assert!(err.contains("broken"), "{err}");
        assert!(
            err.to_lowercase().contains("has not been changed"),
            "the message must reassure the user about their data: {err}"
        );
        // Dev's cure is moving the file aside by hand: this message is shown on a
        // screen that replaces the app, so Settings cannot be reached from it and
        // the Rebuild button would act on the in-memory stand-in.
        match MIGRATION_MODE {
            Mode::Dev => assert!(err.to_lowercase().contains("move the file"), "{err}"),
            Mode::Release => {}
        }
        // Negative as well as positive: "move the file" being present does not
        // stop "or rebuild from Settings → Danger" being added beside it.
        assert!(!err.contains("Settings"), "{err}");
        assert!(!err.contains("Danger"), "{err}");
    }

    #[test]
    fn a_step_runs_inside_the_migrations_transaction() {
        // The contract documented on `Step::Rust`, pinned: a step sees an open
        // transaction, so anything it does has to nest.
        fn asserts_in_a_transaction(conn: &Connection) -> Result<(), String> {
            if conn.is_autocommit() {
                return Err("the step was handed a connection outside a transaction".into());
            }
            // A savepoint is the only nestable unit; a BEGIN here would fail.
            conn.execute_batch("SAVEPOINT s; RELEASE s;")
                .map_err(|e| e.to_string())
        }
        static STEPS: &[Step] = &[Step::Rust(asserts_in_a_transaction)];
        let list = [Migration {
            version: 1,
            name: "nested",
            older_builds: OlderBuilds::Refused,
            steps: STEPS,
        }];
        let c = Connection::open_in_memory().unwrap();

        run(&c, &list).unwrap();

        assert_eq!(current_version(&c).unwrap(), 1);
    }

    #[test]
    fn a_hand_edited_version_table_converges_to_one_row() {
        let c = Connection::open_in_memory().unwrap();
        ensure_version_table(&c).unwrap();
        // Two *different* values, the lower one inserted first. With two equal
        // values this test cannot tell `max(version)` apart from "whichever row
        // happens to come back first", and that difference decides whether
        // migration 2 — already applied, per the highest row — is run again.
        c.execute("INSERT INTO schema_version (version) VALUES (1)", [])
            .unwrap();
        c.execute("INSERT INTO schema_version (version) VALUES (2)", [])
            .unwrap();
        let list = [
            Migration {
                version: 1,
                name: "one",
                older_builds: OlderBuilds::Refused,
                steps: OK_STEPS,
            },
            Migration {
                version: 2,
                name: "two",
                older_builds: OlderBuilds::Refused,
                steps: PROBE2_STEPS,
            },
            Migration {
                version: 3,
                name: "three",
                older_builds: OlderBuilds::Refused,
                steps: PROBE3_STEPS,
            },
        ];

        run(&c, &list).unwrap();

        assert!(
            !table_exists(&c, "probe2"),
            "the file records version 2; reading the first row instead of the \
             highest would re-run migration 2"
        );
        assert!(table_exists(&c, "probe3"), "migration 3 was still missing");

        let rows: i64 = c
            .query_row("SELECT count(*) FROM schema_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1);
        assert_eq!(current_version(&c).unwrap(), 3);
    }

    #[test]
    fn migration_versions_are_strictly_increasing() {
        // The runner applies the list in order and records the highest version
        // it reaches. An out-of-order or duplicated version silently skips a
        // migration on some files and not others.
        let versions: Vec<i64> = MIGRATIONS.iter().map(|m| m.version).collect();
        assert!(
            versions.windows(2).all(|w| w[0] < w[1]),
            "MIGRATIONS must be sorted by version with no duplicates: {versions:?}"
        );
        assert!(
            versions.iter().all(|v| *v >= 1),
            "versions start at 1; 0 means 'no migration applied': {versions:?}"
        );
    }

    fn table_exists(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
            > 0
    }

    /// FNV-1a over a text, with `\r` skipped so a Windows checkout and a Unix
    /// one agree. Hand-rolled because a hash is not worth a dependency.
    fn fingerprint(text: &str) -> u64 {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        for b in text.as_bytes().iter().filter(|b| **b != b'\r') {
            hash ^= u64::from(*b);
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
        hash
    }

    #[test]
    fn the_first_migration_never_changes() {
        // Files already at version 1 never run it again, so an edit here would
        // reach new installs only, and the two would quietly differ. A new
        // column is a new migration.
        assert_eq!(
            fingerprint(include_str!("../migrations/0001_initial.sql")),
            0x6257_0930_ba9c_6334,
            "src-tauri/migrations/0001_initial.sql changed. Applied migrations are \
             frozen: undo the edit and add a new migration instead"
        );
    }

    /// Every app table's columns (name, type, not-null, default, key) and every
    /// index's columns, comparable across two ways of building a database.
    fn shape(conn: &Connection) -> Vec<String> {
        let mut out = Vec::new();
        let tables: Vec<String> = conn
            .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name NOT LIKE 'sqlite_%' \
                 AND name NOT IN ('schema_version', 'schema_compat', 'baseline_revision') ORDER BY name",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        for t in tables {
            let mut cols = conn
                .prepare(&format!("PRAGMA table_info(\"{t}\")"))
                .unwrap();
            let rows = cols
                .query_map([], |r| {
                    Ok(format!(
                        "{t}.{} {} notnull={} default={:?} pk={}",
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, i64>(5)?,
                    ))
                })
                .unwrap();
            out.extend(rows.map(|r| r.unwrap()));
        }
        let mut idx = conn
            .prepare(
                "SELECT m.name, ii.name FROM sqlite_master m, pragma_index_info(m.name) ii \
                 WHERE m.type = 'index' AND m.name NOT LIKE 'sqlite_%' \
                 ORDER BY m.name, ii.seqno",
            )
            .unwrap();
        let rows = idx
            .query_map([], |r| {
                Ok(format!(
                    "index {} on {}",
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?
                ))
            })
            .unwrap();
        out.extend(rows.map(|r| r.unwrap()));
        out
    }

    #[test]
    fn the_migrations_and_schema_sql_build_the_same_tables() {
        // The desktop builds its file through the migrations; the web app and a
        // sync rebuild create theirs from schema.sql. A migration without the
        // matching schema.sql edit (or the reverse) splits the two.
        let migrated = Connection::open_in_memory().unwrap();
        run(&migrated, MIGRATIONS).unwrap();
        let direct = Connection::open_in_memory().unwrap();
        direct.execute_batch(crate::db::SCHEMA).unwrap();

        assert_eq!(
            shape(&migrated),
            shape(&direct),
            "src/storage/schema.sql and the migrations disagree: a schema change \
             needs both a new migration and the same change in schema.sql"
        );
    }

    #[test]
    fn migration_four_adds_the_link_status_and_moves_it_out_of_extra() {
        // A file at migration 3: one link as every desktop has it, one whose
        // status arrived from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..3]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p', 'w', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p', 'Build', 't', 't'), ('t2', 'p', 'Ship', 't', 't');
             INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at)
               VALUES ('l1', 't1', 'linear', 'uuid-1', 'ENG-1', 'https://linear.app/x', 't');
             INSERT INTO task_links (id, task_id, source, external_id, linked_at, _extra)
               VALUES ('l2', 't2', 'linear', 'uuid-2', 't',
                       '{\"status\":\"done\",\"status_name\":\"Done\",\"later\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..4]).unwrap(), 4);

        let row = |id: &str| -> (String, Option<String>, Option<String>, Option<String>) {
            c.query_row(
                "SELECT identifier IS NULL, status, status_name, _extra FROM task_links WHERE id = ?1",
                [id],
                |r| Ok((r.get::<_, bool>(0)?.to_string(), r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        };
        assert_eq!(row("l1"), ("false".into(), None, None, None));
        assert_eq!(
            row("l2"),
            (
                "true".into(),
                Some("done".into()),
                Some("Done".into()),
                Some("{\"later\":1}".into())
            )
        );
        // Both unique indexes survived the rebuild.
        assert!(c
            .execute(
                "INSERT INTO task_links (id, task_id, source, external_id, linked_at)
                   VALUES ('l3', 't1', 'linear', 'uuid-3', 't')",
                [],
            )
            .is_err());
    }

    #[test]
    fn migration_seven_adds_the_own_time_and_moves_it_out_of_extra() {
        // A file at migration 6: one day as every desktop has it, one whose
        // own time arrived from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..6]).unwrap();
        c.execute_batch(
            "INSERT INTO working_days (id, day, working, created_at, updated_at)
               VALUES ('d1', '2026-11-02', 0, 't', 't');
             INSERT INTO working_days (id, day, working, created_at, updated_at, _extra)
               VALUES ('d2', '2026-11-03', 1, 't', 't', '{\"minutes\":240,\"later\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..7]).unwrap(), 7);

        let row = |id: &str| -> (i64, Option<i64>, Option<String>) {
            c.query_row(
                "SELECT working, minutes, _extra FROM working_days WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(row("d1"), (0, None, None));
        assert_eq!(row("d2"), (1, Some(240), Some("{\"later\":1}".into())));
    }

    #[test]
    fn migration_eight_adds_the_invoice_contacts_and_moves_them_out_of_extra() {
        // A file at migration 7: one client as every desktop has it, one whose
        // contacts arrived from sync before this build knew the columns.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..7]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w', 'W', '#000000', 't', 't');
             INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('c1', 'w', 'Plain', '#000000', 't', 't');
             INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at, _extra)
               VALUES ('c2', 'w', 'Synced', '#000000', 't', 't',
                 '{\"sevdesk_contact_id\":\"123\",\"easybill_customer_id\":\"456\",\"later\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..8]).unwrap(), 8);

        let row = |id: &str| -> (Option<String>, Option<String>, Option<String>) {
            c.query_row(
                "SELECT sevdesk_contact_id, easybill_customer_id, _extra FROM clients WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(row("c1"), (None, None, None));
        assert_eq!(
            row("c2"),
            (
                Some("123".into()),
                Some("456".into()),
                Some("{\"later\":1}".into())
            )
        );
    }

    #[test]
    fn migration_twelve_adds_the_daily_total_box_and_moves_it_out_of_extra() {
        // A file at migration 11: a workspace as every desktop has it, and one
        // whose box arrived from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..11]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'Plain', '#000000', 't', 't');
             INSERT INTO workspaces (id, name, color, created_at, updated_at, _extra)
               VALUES ('w2', 'Synced', '#000000', 't', 't',
                 '{\"in_daily_total\":0,\"later\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..12]).unwrap(), 12);

        let row = |id: &str| -> (i64, Option<String>) {
            c.query_row(
                "SELECT in_daily_total, _extra FROM workspaces WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(row("w1"), (1, None));
        assert_eq!(row("w2"), (0, Some("{\"later\":1}".into())));
    }

    #[test]
    fn due_date_moves_out_of_extra() {
        // A file at migration 15: a task without a date, and tasks whose date
        // arrived from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..15]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p1', 'Plain', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t2', 'p1', 'Synced', 't', 't',
                 '{\"due_date\":\"2026-11-14\",\"x\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t3', 'p1', 'Only key', 't', 't', '{\"due_date\":\"2026-12-01\"}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t4', 'p1', 'Other', 't', 't', '{\"x\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..16]).unwrap(), 16);

        let task = |id: &str| -> (Option<String>, Option<String>) {
            c.query_row(
                "SELECT due_date, _extra FROM tasks WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(task("t1"), (None, None));
        assert_eq!(
            task("t2"),
            (Some("2026-11-14".into()), Some("{\"x\":1}".into()))
        );
        assert_eq!(task("t3"), (Some("2026-12-01".into()), None));
        assert_eq!(task("t4"), (None, Some("{\"x\":1}".into())));
    }

    #[test]
    fn star_and_my_day_move_out_of_extra() {
        // A file at migration 17: a plain task, and tasks whose star or My Day
        // arrived from sync before this build knew the columns.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..17]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p1', 'Plain', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t2', 'p1', 'Both', 't', 't',
                 '{\"starred\":1,\"my_day\":\"2026-11-24\",\"x\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t3', 'p1', 'Star only', 't', 't', '{\"starred\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t4', 'p1', 'Other', 't', 't', '{\"x\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..18]).unwrap(), 18);

        let task = |id: &str| -> (i64, Option<String>, Option<String>) {
            c.query_row(
                "SELECT starred, my_day, _extra FROM tasks WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(task("t1"), (0, None, None));
        assert_eq!(
            task("t2"),
            (1, Some("2026-11-24".into()), Some("{\"x\":1}".into()))
        );
        assert_eq!(task("t3"), (1, None, None));
        assert_eq!(task("t4"), (0, None, Some("{\"x\":1}".into())));
    }

    #[test]
    fn migration_19_moves_number_out_of_extra() {
        // A file at migration 18: a plain task, and tasks whose number arrived
        // from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..18]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p1', 'Plain', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t2', 'p1', 'Only', 't', 't', '{\"number\":7}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t3', 'p1', 'And more', 't', 't', '{\"number\":8,\"x\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t4', 'p1', 'Other', 't', 't', '{\"x\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..19]).unwrap(), 19);

        let task = |id: &str| -> (Option<i64>, Option<String>) {
            c.query_row(
                "SELECT number, _extra FROM tasks WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(task("t1"), (None, None));
        assert_eq!(task("t2"), (Some(7), None));
        assert_eq!(task("t3"), (Some(8), Some("{\"x\":1}".into())));
        assert_eq!(task("t4"), (None, Some("{\"x\":1}".into())));
    }

    #[test]
    fn migration_23_moves_working_until_out_of_extra() {
        // A file at migration 22: a plain row, and rows whose `working_until`
        // arrived from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..22]).unwrap();
        c.execute_batch(
            "INSERT INTO agent_work (id, agent, session_id, day, started_at, last_at,
                                     created_at, updated_at, _extra)
               VALUES ('a1', 'codex', 's', '2026-12-23', 't', 't', 't', 't', NULL),
                      ('a2', 'codex', 's', '2026-12-23', 't', 't', 't', 't',
                       '{\"working_until\":\"u\"}'),
                      ('a3', 'codex', 's', '2026-12-23', 't', 't', 't', 't',
                       '{\"working_until\":\"u\",\"x\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..23]).unwrap(), 23);

        let row = |id: &str| -> (Option<String>, Option<String>) {
            c.query_row(
                "SELECT working_until, _extra FROM agent_work WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(row("a1"), (None, None));
        assert_eq!(row("a2"), (Some("u".into()), None));
        assert_eq!(row("a3"), (Some("u".into()), Some("{\"x\":1}".into())));
    }

    #[test]
    fn migration_22_moves_pin_and_color_out_of_extra() {
        // A file at migration 21: a plain note, and notes whose pin or colour
        // arrived from sync before this build knew the columns.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..21]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO notes (id, workspace_id, type, title, body, body_rev, note_date,
                                created_at, updated_at, _extra)
               VALUES ('n1', 'w1', 'normal', 'Plain', '', 'r', '2026-12-19', 't', 't', NULL),
                      ('n2', 'w1', 'normal', 'Both', '', 'r', '2026-12-19', 't', 't',
                       '{\"pinned\":1,\"color\":\"yellow\"}'),
                      ('n3', 'w1', 'normal', 'And more', '', 'r', '2026-12-19', 't', 't',
                       '{\"color\":\"blue\",\"x\":1}'),
                      ('n4', 'w1', 'normal', 'Other', '', 'r', '2026-12-19', 't', 't',
                       '{\"x\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..22]).unwrap(), 22);

        let note = |id: &str| -> (i64, Option<String>, Option<String>) {
            c.query_row(
                "SELECT pinned, color, _extra FROM notes WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(note("n1"), (0, None, None));
        assert_eq!(note("n2"), (1, Some("yellow".into()), None));
        assert_eq!(
            note("n3"),
            (0, Some("blue".into()), Some("{\"x\":1}".into()))
        );
        assert_eq!(note("n4"), (0, None, Some("{\"x\":1}".into())));
    }

    #[test]
    fn migration_21_moves_note_id_out_of_extra() {
        // A file at migration 20: a plain task, and tasks whose note arrived
        // from sync before this build knew the column.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..20]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p1', 'Plain', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t2', 'p1', 'Only', 't', 't', '{\"note_id\":\"n1\"}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t3', 'p1', 'And more', 't', 't', '{\"note_id\":\"n2\",\"x\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t4', 'p1', 'Other', 't', 't', '{\"x\":1}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..21]).unwrap(), 21);

        let task = |id: &str| -> (Option<String>, Option<String>) {
            c.query_row(
                "SELECT note_id, _extra FROM tasks WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(task("t1"), (None, None));
        assert_eq!(task("t2"), (Some("n1".into()), None));
        assert_eq!(task("t3"), (Some("n2".into()), Some("{\"x\":1}".into())));
        assert_eq!(task("t4"), (None, Some("{\"x\":1}".into())));
    }

    #[test]
    fn task_type_moves_out_of_extra() {
        // A file at migration 12: rows as every desktop has them, and rows
        // whose type arrived from sync before this build knew the columns.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..12]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'Plain', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at, _extra)
               VALUES ('p2', 'w1', 'Synced', '#000000', 't', 't',
                 '{\"default_task_type\":\"todo\",\"x\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p1', 'Plain', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t2', 'p1', 'Synced', 't', 't',
                 '{\"task_type\":\"todo\",\"x\":1}');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at, _extra)
               VALUES ('t3', 'p1', 'Only key', 't', 't', '{\"task_type\":\"todo\"}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..13]).unwrap(), 13);

        let project = |id: &str| -> (String, Option<String>) {
            c.query_row(
                "SELECT default_task_type, _extra FROM projects WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        let task = |id: &str| -> (String, Option<String>) {
            c.query_row(
                "SELECT task_type, _extra FROM tasks WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(project("p1"), ("timed".into(), None));
        assert_eq!(project("p2"), ("todo".into(), Some("{\"x\":1}".into())));
        assert_eq!(task("t1"), ("timed".into(), None));
        assert_eq!(task("t2"), ("todo".into(), Some("{\"x\":1}".into())));
        assert_eq!(task("t3"), ("todo".into(), None));
    }

    #[test]
    fn migration_fourteen_lets_an_issue_be_linked_to_several_tasks() {
        // A file at migration 13, with a task linked to one Linear issue.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..13]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p1', 'A', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t2', 'p1', 'B', 't', 't');
             INSERT INTO task_links (id, task_id, source, external_id, linked_at)
               VALUES ('t1:linear:uuid-1', 't1', 'linear', 'uuid-1', 't');",
        )
        .unwrap();
        let second = "INSERT INTO task_links (id, task_id, source, external_id, linked_at)
                        VALUES ('t2:linear:uuid-1', 't2', 'linear', 'uuid-1', 't')";
        assert!(c.execute(second, []).is_err(), "unique before 14");

        assert_eq!(run(&c, &MIGRATIONS[..14]).unwrap(), 14);

        c.execute(second, []).unwrap();
        let holders: i64 = c
            .query_row(
                "SELECT count(*) FROM task_links WHERE source = 'linear' AND external_id = 'uuid-1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(holders, 2);
    }

    #[test]
    fn task_field_scope_moves_out_of_extra() {
        // A file at migration 14: a workspace's field, and fields whose
        // client or project arrived from sync before this build knew them.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..14]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'W', '#000000', 't', 't');
             INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('c1', 'w1', 'C', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, client_id, name, color, created_at, updated_at)
               VALUES ('p1', 'w1', 'c1', 'P', '#000000', 't', 't');
             INSERT INTO task_fields (id, workspace_id, label, type, created_at, updated_at)
               VALUES ('f1', 'w1', 'Plain', 'text', 't', 't');
             INSERT INTO task_fields (id, workspace_id, label, type, created_at, updated_at, _extra)
               VALUES ('f2', 'w1', 'Project', 'text', 't', 't',
                 '{\"project_id\":\"p1\",\"x\":1}');
             INSERT INTO task_fields (id, workspace_id, label, type, created_at, updated_at, _extra)
               VALUES ('f3', 'w1', 'Client', 'text', 't', 't', '{\"client_id\":\"c1\"}');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..15]).unwrap(), 15);

        let field = |id: &str| -> (Option<String>, Option<String>, Option<String>) {
            c.query_row(
                "SELECT client_id, project_id, _extra FROM task_fields WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(field("f1"), (None, None, None));
        assert_eq!(
            field("f2"),
            (None, Some("p1".into()), Some("{\"x\":1}".into()))
        );
        assert_eq!(field("f3"), (Some("c1".into()), None, None));
    }

    #[test]
    fn migration_five_lets_a_task_hold_several_issues_of_one_tracker() {
        // A file at migration 4, with a task linked to one Linear issue.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..4]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p', 'w', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p', 'Build', 't', 't'), ('t2', 'p', 'Ship', 't', 't');
             INSERT INTO task_links (id, task_id, source, external_id, linked_at)
               VALUES ('t1:linear', 't1', 'linear', 'uuid-1', 't');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..5]).unwrap(), 5);

        // a second issue of the same tracker on the same task
        c.execute(
            "INSERT INTO task_links (id, task_id, source, external_id, linked_at)
               VALUES ('t1:linear:uuid-2', 't1', 'linear', 'uuid-2', 't')",
            [],
        )
        .unwrap();
        let count: i64 = c
            .query_row(
                "SELECT count(*) FROM task_links WHERE task_id = 't1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
        // one issue still belongs to one task
        assert!(c
            .execute(
                "INSERT INTO task_links (id, task_id, source, external_id, linked_at)
                   VALUES ('t2:linear:uuid-1', 't2', 'linear', 'uuid-1', 't')",
                [],
            )
            .is_err());
    }

    #[test]
    fn migration_three_adds_an_empty_breaks_table_and_keeps_every_entry() {
        // A file at migration 2 holding a time entry, as every desktop has today.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..2]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p', 'w', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p', 'Build', 't', 't');
             INSERT INTO time_entries (id, task_id, start_time, end_time, duration_ms, created_at, updated_at)
               VALUES ('e1', 't1', '2026-10-09T09:00:00.000Z', '2026-10-09T10:00:00.000Z', 3600000, 't', 't');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..3]).unwrap(), 3);

        let breaks: i64 = c
            .query_row("SELECT COUNT(*) FROM breaks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(breaks, 0);
        let entries: i64 = c
            .query_row("SELECT COUNT(*) FROM time_entries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(entries, 1);
        // A running break: no end, the note defaults to empty.
        c.execute(
            "INSERT INTO breaks (id, start_time, created_at, updated_at)
               VALUES ('b1', '2026-10-09T12:00:00.000Z', 't', 't')",
            [],
        )
        .unwrap();
        let note: String = c
            .query_row("SELECT note FROM breaks WHERE id = 'b1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(note, "");
    }

    #[test]
    fn migration_two_keeps_every_link_and_lets_a_new_one_lack_its_details() {
        // A file at migration 1 holding a link, as every desktop has today.
        let c = Connection::open_in_memory().unwrap();
        run(&c, &MIGRATIONS[..1]).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w', 'W', '#000000', 't', 't');
             INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('p', 'w', 'P', '#000000', 't', 't');
             INSERT INTO tasks (id, project_id, title, created_at, updated_at)
               VALUES ('t1', 'p', 'Fix login', 't', 't'), ('t2', 'p', 'Imported', 't', 't');
             INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at)
               VALUES ('l1', 't1', 'linear', 'uuid-1', 'ENG-214', 'https://linear.app/x', 't');",
        )
        .unwrap();

        assert_eq!(run(&c, &MIGRATIONS[..2]).unwrap(), 2);

        let kept: (String, String) = c
            .query_row(
                "SELECT identifier, url FROM task_links WHERE id = 'l1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(kept, ("ENG-214".into(), "https://linear.app/x".into()));
        // Imported from a backup: the tracker's id only, the rest unknown yet.
        c.execute(
            "INSERT INTO task_links (id, task_id, source, external_id, linked_at)
               VALUES ('l2', 't2', 'linear', 'uuid-2', 't')",
            [],
        )
        .unwrap();
        // Both unique indexes survived the rebuild.
        assert!(c
            .execute(
                "INSERT INTO task_links (id, task_id, source, external_id, linked_at)
                   VALUES ('l3', 't1', 'linear', 'uuid-3', 't')",
                [],
            )
            .is_err());
    }

    #[test]
    fn a_fresh_database_records_the_current_baseline_revision() {
        let c = Connection::open_in_memory().unwrap();
        crate::db::init_for_test(&c).unwrap();
        assert_eq!(stored_baseline(&c).unwrap(), Some(BASELINE_REVISION));
    }

    #[test]
    fn a_database_built_from_an_older_schema_is_refused_with_a_cure_it_can_reach() {
        let c = Connection::open_in_memory().unwrap();
        crate::db::init_for_test(&c).unwrap();
        // Simulate what a developer's file looks like after schema.sql gains a column:
        // fully migrated, but built from the previous baseline.
        c.execute(
            "UPDATE baseline_revision SET revision = ?1",
            [BASELINE_REVISION - 1],
        )
        .unwrap();

        let err = migrate(&c).unwrap_err();

        assert!(
            err.to_lowercase().contains("move the file"),
            "the message must name a cure the user can actually reach - the error \
             screen replaces the shell, so Settings -> Danger is not one: {err}"
        );
        assert!(
            err.contains(&(BASELINE_REVISION - 1).to_string()),
            "the message must name the file's revision: {err}"
        );
        // Asserted negatively as well as positively: "move the file" being
        // present does not stop a future edit from adding "or rebuild from
        // Settings → Danger" beside it, which is the dead end this pins shut.
        assert!(!err.contains("Settings"), "{err}");
        assert!(!err.contains("Danger"), "{err}");
    }

    #[test]
    fn a_database_that_predates_the_mechanism_is_refused_before_anything_is_written() {
        let c = Connection::open_in_memory().unwrap();
        // A file from before versioned migrations: application tables, no
        // `schema_version`, no `baseline_revision`. `clients` carries every
        // column the current schema has so that migration 1 would *succeed*
        // against this file — that is the whole hazard. `client_goals` is the
        // older shape, missing the timestamp columns, so the file that got
        // stamped as current would then fail on the first client save with a
        // goal.
        c.execute_batch(
            "CREATE TABLE clients (
               id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
               color TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
               hourly_rate_cents INTEGER, currency TEXT NOT NULL DEFAULT 'EUR',
               lexware_contact_id TEXT, tax_type TEXT NOT NULL DEFAULT 'net',
               tax_rate_percentage REAL NOT NULL DEFAULT 19,
               goal_min_minutes INTEGER, goal_desired_minutes INTEGER,
               archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL, deleted_at TEXT);
             CREATE TABLE client_goals (
               id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id),
               label TEXT NOT NULL DEFAULT '', minutes INTEGER NOT NULL);",
        )
        .unwrap();

        let err = migrate(&c).unwrap_err();

        assert!(
            err.to_lowercase().contains("move the file"),
            "the message must name a cure the user can reach: {err}"
        );
        assert!(!err.contains("Settings"), "{err}");
        assert!(!err.contains("Danger"), "{err}");
        assert!(
            !table_exists(&c, "baseline_revision"),
            "the old shape must not be stamped as current"
        );
        assert!(
            !table_exists(&c, "schema_version"),
            "a file we refuse must be left exactly as it was"
        );
        let goal_columns: Vec<String> = c
            .prepare("PRAGMA table_info(client_goals)")
            .unwrap()
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert!(
            !goal_columns.iter().any(|n| n == "updated_at"),
            "CREATE TABLE IF NOT EXISTS cannot add the column, which is why the \
             file has to be refused rather than migrated"
        );
    }

    #[test]
    fn a_database_built_from_a_newer_schema_is_refused_too() {
        let c = Connection::open_in_memory().unwrap();
        crate::db::init_for_test(&c).unwrap();
        c.execute(
            "UPDATE baseline_revision SET revision = ?1",
            [BASELINE_REVISION + 1],
        )
        .unwrap();

        let err = migrate(&c).unwrap_err();

        assert!(err.contains("newer"), "{err}");
    }

    #[test]
    fn a_matching_baseline_opens_without_complaint() {
        let c = Connection::open_in_memory().unwrap();
        crate::db::init_for_test(&c).unwrap();
        assert!(migrate(&c).is_ok(), "a second open must be silent");
    }
}
