//! The database as Tauri-managed state: leased connections for commands, and
//! the close/install pair a database move needs.
//!
//! A database move does not use `close`/`install` in-session: an SDK
//! limitation makes `close` unable to finish once sync has ever connected in
//! this process, so `set_db_path` defers a folder change to the next launch
//! (`lib.rs`'s `apply_pending_move`). `close`, `close_within`, `install` and
//! `mark_failed` have no production caller (`#[allow(dead_code)]`) but stay
//! as `AppDb`'s general contract, tested below: `close_within` is how the
//! sync controller's `powersync` canary test demonstrates the limitation, and
//! they are the way back to an in-session move if a `powersync` upgrade
//! lifts it.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use rusqlite::Connection;
use tokio::sync::RwLock;

use crate::db::Opened;

/// How long `close` waits for each SDK actor task to end. Bounded: a task
/// that never ends must not hang a settings click.
#[allow(dead_code)]
const ACTOR_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(5);

/// How long a reader waits on a locked file before giving up. The SDK sets a
/// busy timeout on its writer only.
const READER_BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// What `AppDb` holds.
enum Slot {
    Open(Opened),
    /// Between `close` and `install`: a move is under way.
    #[allow(dead_code)]
    Swapping,
    /// A move failed and the database could not be reopened either.
    #[allow(dead_code)]
    Failed,
}

/// Tauri-managed state: the open database, or nothing while it is being swapped.
///
/// Commands clone the `PowerSyncDatabase` out under a read lock and lease a
/// connection from it; the lock is not held across the query. `close` takes
/// the write lock, disconnects sync, drops the database and waits for the
/// SDK's actor tasks to end — the only way the file is released, because the
/// SDK has no `close()` and the actors keep the pool alive until every clone
/// is gone.
///
/// The second field is the handle's epoch ([`AppDb::epoch`]).
pub struct AppDb(RwLock<Slot>, AtomicU64);

/// Epochs are unique across every `AppDb` in the process, so two handles
/// never share one.
static EPOCHS: AtomicU64 = AtomicU64::new(1);

fn next_epoch() -> u64 {
    EPOCHS.fetch_add(1, Ordering::SeqCst)
}

impl AppDb {
    pub fn new(opened: Opened) -> Self {
        Self(
            RwLock::new(Slot::Open(opened)),
            AtomicU64::new(next_epoch()),
        )
    }

    /// Which open database this is: changes whenever [`Self::install`] puts
    /// a new one in place. The sync connector is built once per epoch
    /// (`sync::connection`), because it holds the database handle.
    pub fn epoch(&self) -> u64 {
        self.1.load(Ordering::SeqCst)
    }

    /// A clone of the open database, for the sync connector.
    pub async fn database(&self) -> Result<powersync::PowerSyncDatabase, String> {
        match &*self.0.read().await {
            Slot::Open(o) => Ok(o.db.clone()),
            Slot::Swapping => Err(swapping()),
            Slot::Failed => Err(failed()),
        }
    }

    /// Run `f` on one of the read-only connections. Anything that writes fails
    /// with SQLite's "readonly database" error rather than succeeding quietly.
    pub async fn read<T>(
        &self,
        f: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let db = self.database().await?;
        let conn = db.reader().await.map_err(|e| e.to_string())?;
        // Per lease, because the SDK offers no hook when it opens a reader;
        // `sqlite3_busy_timeout` is a field assignment, not a query.
        conn.busy_timeout(READER_BUSY_TIMEOUT)
            .map_err(|e| e.to_string())?;
        f(&conn)
    }

    /// Run `f` on the single writer connection.
    pub async fn write<T>(
        &self,
        f: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let db = self.database().await?;
        let conn = db.writer().await.map_err(|e| e.to_string())?;
        f(&conn)
    }

    /// Release the database file. The first half of a swap; `install` is the
    /// second. Until then every `read`/`write` is refused with a message.
    ///
    /// The WAL is checkpointed into the main file first. A reader that has
    /// served a query keeps a shared lock until it closes, so the writer is not
    /// the last connection out and cannot fold the WAL back in on close — and
    /// the readers are read-only, so they cannot either. Without the
    /// checkpoint, recent writes stay in the `-wal` sidecar. If it cannot
    /// complete, nothing is closed and the error is returned.
    ///
    /// Also an error: an actor task that has not ended within the timeout. The
    /// database is then already dropped but the file may still be held open,
    /// so the caller must not move it.
    #[allow(dead_code)]
    pub async fn close(&self) -> Result<(), String> {
        self.close_within(ACTOR_SHUTDOWN_TIMEOUT).await
    }

    /// `pub(crate)` so a test outside this module can use a short timeout
    /// instead of waiting out `close`'s real one — see the sync controller's
    /// `powersync` canary test.
    #[allow(dead_code)]
    pub(crate) async fn close_within(&self, actor_timeout: Duration) -> Result<(), String> {
        let taken = {
            let mut slot = self.0.write().await;
            if let Slot::Open(opened) = &*slot {
                checkpoint_wal(&opened.db).await?;
            }
            std::mem::replace(&mut *slot, Slot::Swapping)
        };
        let Slot::Open(Opened { db, tasks }) = taken else {
            return Ok(());
        };
        // The stand-in never registered actors, and asking the SDK to
        // disconnect actors that do not exist panics.
        if !tasks.is_empty() {
            db.disconnect().await;
        }
        drop(db);
        let mut still_running = 0;
        for task in tasks {
            // The actors end once the last database clone is gone; a command
            // still holding one delays that by as long as its query runs.
            if tokio::time::timeout(actor_timeout, task).await.is_err() {
                still_running += 1;
            }
        }
        if still_running > 0 {
            return Err(actor_still_in_use());
        }
        Ok(())
    }

    /// Disconnect sync's upload/download actors without releasing the database
    /// file — unlike `close`, the connection pool stays mounted and `read`/
    /// `write` keep working. For a command about to run DDL directly on the
    /// writer (`rebuild_database`), so an in-flight checkpoint or upload
    /// cannot race the drop.
    ///
    /// A no-op on the stand-in, which registers no actors: disconnecting a
    /// database with none panics inside the SDK, the same hazard
    /// `close_within` guards against.
    pub async fn disconnect(&self) -> Result<(), String> {
        match &*self.0.read().await {
            Slot::Open(opened) => {
                if !opened.tasks.is_empty() {
                    opened.db.disconnect().await;
                }
                Ok(())
            }
            Slot::Swapping => Err(swapping()),
            Slot::Failed => Err(failed()),
        }
    }

    /// Start sync's upload/download actors against a service. Refused on the
    /// stand-in, which registers no actors: asking the SDK to connect a
    /// database without them panics, the hazard `disconnect` guards against.
    pub async fn connect(&self, options: powersync::SyncOptions) -> Result<(), String> {
        match &*self.0.read().await {
            Slot::Open(opened) if !opened.tasks.is_empty() => {
                opened.db.connect(options).await;
                Ok(())
            }
            Slot::Open(_) => Err("sync cannot start: the database is not open".into()),
            Slot::Swapping => Err(swapping()),
            Slot::Failed => Err(failed()),
        }
    }

    /// Put an open database in place. The second half of a swap.
    #[allow(dead_code)]
    pub async fn install(&self, opened: Opened) {
        let mut slot = self.0.write().await;
        *slot = Slot::Open(opened);
        self.1.store(next_epoch(), Ordering::SeqCst);
    }

    /// Record that the database is closed and could not be reopened, so every
    /// command says to restart instead of "try again in a moment".
    #[allow(dead_code)]
    pub async fn mark_failed(&self) {
        *self.0.write().await = Slot::Failed;
    }
}

/// `PRAGMA wal_checkpoint(TRUNCATE)` on the writer, refusing if a reader kept
/// it from copying every frame back. A no-op on a database not in WAL mode.
#[allow(dead_code)]
async fn checkpoint_wal(db: &powersync::PowerSyncDatabase) -> Result<(), String> {
    let conn = db.writer().await.map_err(|e| e.to_string())?;
    let busy: i64 = conn
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if busy != 0 {
        return Err(checkpoint_still_in_use());
    }
    Ok(())
}

/// The WAL checkpoint itself could not complete — a reader kept a shared
/// lock — distinct from [`actor_still_in_use`]: the sync controller's
/// `powersync` canary specifically wants the actor-timeout path, and needs a
/// message it cannot also get from this one.
#[allow(dead_code)]
fn checkpoint_still_in_use() -> String {
    "The database is still in use and could not be checkpointed. Nothing was moved; \
     try again in a moment."
        .into()
}

/// An SDK actor task did not end within the timeout — the case `powersync`
/// 0.0.7's `DownloadActor` leak (see the sync controller's canary test)
/// always produces once sync has ever connected.
#[allow(dead_code)]
fn actor_still_in_use() -> String {
    "The database is still in use: a background task did not stop in time. \
     Nothing was moved; try again in a moment."
        .into()
}

fn swapping() -> String {
    "The database is being moved or rebuilt. Try again in a moment.".into()
}

fn failed() -> String {
    concat!(
        "The database could not be reopened. Please restart ",
        crate::identity::app_name!(),
        "."
    )
    .into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::NewWorkspace;

    /// The same values `db::tests`' `sample_workspace` fixture uses.
    fn sample_workspace() -> NewWorkspace {
        NewWorkspace {
            name: "WS".into(),
            color: "#123456".into(),
            icon: String::new(),
            organization_id: None,
            hourly_rate_cents: None,
            currency: "EUR".into(),
            sort_order: 0,
        }
    }

    async fn open_in(dir: &tempfile::TempDir, name: &str) -> AppDb {
        AppDb::new(crate::db::open(dir.path().join(name)).await.unwrap())
    }

    #[tokio::test]
    async fn a_write_through_read_fails_loudly() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        let err = db
            .read(|c| {
                c.execute("CREATE TABLE nope (x)", [])
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .await
            .unwrap_err();
        assert!(
            err.contains("readonly") || err.contains("read-only") || err.contains("query_only"),
            "{err}"
        );
    }

    #[tokio::test]
    async fn write_and_read_see_the_same_file() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        let ws = db
            .write(|c| crate::db::create_workspace(c, sample_workspace()))
            .await
            .unwrap();
        let all = db.read(crate::db::list_workspaces).await.unwrap();
        assert!(all.iter().any(|w| w.id == ws.id));
    }

    #[tokio::test]
    async fn after_close_the_file_can_be_moved() {
        // Windows refuses to rename an open file; this is what a move needs.
        let dir = tempfile::tempdir().unwrap();
        let from = dir.path().join("z.db");
        let db = AppDb::new(crate::db::open(&from).await.unwrap());
        db.write(|c| crate::db::list_workspaces(c).map(|_| ()))
            .await
            .unwrap();
        db.close().await.unwrap();
        std::fs::rename(&from, dir.path().join("moved.db"))
            .expect("file still held open after close()");
    }

    #[tokio::test]
    async fn a_closed_handle_refuses_instead_of_panicking() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        db.close().await.unwrap();
        assert!(db.read(crate::db::list_workspaces).await.is_err());
    }

    /// Length of `path` plus `suffix` (e.g. "-wal"), or `None` when absent.
    fn sidecar_len(path: &std::path::Path, suffix: &str) -> Option<u64> {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        std::fs::metadata(std::path::PathBuf::from(name))
            .ok()
            .map(|m| m.len())
    }

    #[tokio::test]
    async fn a_write_just_before_close_travels_with_the_moved_file() {
        // The pool runs in WAL mode. A reader that has served a query keeps its
        // shared lock, so the writer is not the last connection to close and
        // cannot fold the WAL back in; the read-only readers cannot either. Unless
        // close() checkpoints, the write stays in z.db-wal and a move of z.db
        // alone loses it.
        let dir = tempfile::tempdir().unwrap();
        let from = dir.path().join("z.db");
        let to = dir.path().join("moved.db");
        let db = AppDb::new(crate::db::open(&from).await.unwrap());
        db.read(crate::db::list_workspaces).await.unwrap();
        let ws = db
            .write(|c| crate::db::create_workspace(c, sample_workspace()))
            .await
            .unwrap();
        db.read(crate::db::list_workspaces).await.unwrap();
        db.close().await.unwrap();

        assert!(
            matches!(sidecar_len(&from, "-wal"), None | Some(0)),
            "close() must leave no WAL content behind: {:?}",
            sidecar_len(&from, "-wal")
        );
        // The main file alone must carry the data.
        std::fs::rename(&from, &to).unwrap();
        db.install(crate::db::open(&to).await.unwrap()).await;

        let all = db.read(crate::db::list_workspaces).await.unwrap();
        assert!(
            all.iter().any(|w| w.id == ws.id),
            "the workspace written before close() must be in the moved file"
        );
    }

    #[tokio::test]
    async fn the_stand_in_answers_and_closes_without_panicking() {
        // The stand-in has no actors; `disconnect()` on a database without them
        // panics inside the SDK, and close() may be called on whatever is
        // mounted.
        let db = AppDb::new(crate::db::open_stand_in());
        assert!(db
            .read(|c| c
                .query_row("SELECT 1", [], |r| r.get::<_, i64>(0))
                .map_err(|e| e.to_string()))
            .await
            .is_ok());
        db.close().await.unwrap();
        assert!(db.read(crate::db::list_workspaces).await.is_err());
    }

    #[tokio::test]
    async fn close_reports_actors_that_did_not_end() {
        // A clone of the database kept alive elsewhere keeps the SDK's actors,
        // and with them the file, alive. close() must say so, or the caller
        // moves a file that is still open.
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        let held = db.database().await.unwrap();
        let err = db
            .close_within(Duration::from_millis(200))
            .await
            .unwrap_err();
        assert!(err.contains("still in use"), "{err}");
        assert!(!err.contains("  "), "stray whitespace in: {err:?}");
        drop(held);
    }

    #[tokio::test]
    async fn a_failed_handle_says_to_restart() {
        let db = AppDb::new(crate::db::open_stand_in());
        db.close().await.unwrap();
        db.mark_failed().await;
        let err = db.read(crate::db::list_workspaces).await.unwrap_err();
        assert!(err.contains("restart"), "{err}");
        assert!(!err.contains("moment"), "{err}");
    }

    #[tokio::test]
    async fn readers_wait_for_a_locked_file() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        let ms: i64 = db
            .read(|c| {
                c.query_row("PRAGMA busy_timeout", [], |r| r.get(0))
                    .map_err(|e| e.to_string())
            })
            .await
            .unwrap();
        assert_eq!(ms, 5000);
    }

    #[tokio::test]
    async fn disconnect_leaves_the_handle_open_and_usable() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        db.write(|c| crate::db::create_workspace(c, sample_workspace()).map(|_| ()))
            .await
            .unwrap();

        db.disconnect().await.unwrap();

        // unlike close(), the file stays mounted: reads and writes still work
        assert_eq!(db.read(crate::db::list_workspaces).await.unwrap().len(), 1);
        db.write(|c| crate::db::create_workspace(c, sample_workspace()).map(|_| ()))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn disconnect_on_the_stand_in_does_not_panic() {
        // The stand-in has no actors; disconnecting one that has none panics
        // inside the SDK, and rebuild_database calls this unconditionally.
        let db = AppDb::new(crate::db::open_stand_in());
        db.disconnect().await.unwrap();
        assert!(db
            .read(|c| c
                .query_row("SELECT 1", [], |r| r.get::<_, i64>(0))
                .map_err(|e| e.to_string()))
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn install_brings_a_closed_handle_back() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_in(&dir, "z.db").await;
        db.close().await.unwrap();
        db.install(crate::db::open(dir.path().join("z.db")).await.unwrap())
            .await;
        assert!(db.read(crate::db::list_workspaces).await.is_ok());
    }
}
