//! The controller's tests: a real database over a temp file, a mock API,
//! fake tokens and fake events.

mod account_switch;
mod first_run;
mod first_sync_pending;
mod reconnect;
mod sign_out;

use super::*;

use std::sync::atomic::AtomicUsize;

use serde_json::{json, Value};

use crate::db;
use crate::models::{NewClient, NewProject, NewTask, NewWorkspace};
use crate::sync::schema::{raw_table, table_columns, SYNCED_TABLES};
use crate::sync::status::SyncState;
use crate::sync::test_support::{FakeTokens, MockApi};

// ---- doubles ----

#[derive(Default)]
struct FakeEvents {
    statuses: Mutex<Vec<SyncStatusView>>,
    applied: AtomicUsize,
}

impl SyncEvents for FakeEvents {
    fn status(&self, view: &SyncStatusView) {
        self.statuses.lock().unwrap().push(view.clone());
    }

    fn applied(&self) {
        self.applied.fetch_add(1, Ordering::SeqCst);
    }
}

/// The settings store's flags, in memory.
#[derive(Default)]
struct FakeMarkers {
    needs_resync: std::sync::atomic::AtomicBool,
    paused_for: Mutex<Option<u32>>,
    enabled_for: Mutex<Option<String>>,
}

impl FakeMarkers {
    fn needs_resync(&self) -> bool {
        self.needs_resync.load(Ordering::SeqCst)
    }

    fn paused_for(&self) -> Option<u32> {
        *self.paused_for.lock().unwrap()
    }
}

impl SyncMarkers for FakeMarkers {
    fn needs_resync(&self) -> bool {
        FakeMarkers::needs_resync(self)
    }

    fn set_needs_resync(&self, needed: bool) {
        self.needs_resync.store(needed, Ordering::SeqCst);
    }

    fn paused_for(&self) -> Option<u32> {
        FakeMarkers::paused_for(self)
    }

    fn set_paused_for(&self, protocol: Option<u32>) {
        *self.paused_for.lock().unwrap() = protocol;
    }

    fn enabled_for(&self) -> Option<String> {
        self.enabled_for.lock().unwrap().clone()
    }

    fn set_enabled_for(&self, subject: Option<&str>) {
        *self.enabled_for.lock().unwrap() = subject.map(str::to_string);
    }
}

struct Harness {
    _dir: tempfile::TempDir,
    db: AppDb,
    mock: MockApi,
    tokens: Arc<FakeTokens>,
    events: Arc<FakeEvents>,
    markers: Arc<FakeMarkers>,
    controller: SyncController,
}

/// A real database over a temp file, and an API that answers
/// `/sync/status` with `has_data` and every other request with `503` —
/// so a connected SDK retries without ever completing an upload, and
/// the queue stays exactly as the controller left it.
async fn harness(has_data: bool) -> Harness {
    let mock = MockApi::start_with(move |request| {
        if request.path == "/sync/status" {
            let rows = if has_data { 3 } else { 0 };
            (
                200,
                json!({ "hasData": has_data, "rows": rows }).to_string(),
            )
        } else {
            (503, json!({ "error": "unavailable in tests" }).to_string())
        }
    });
    harness_with(mock).await
}

/// [`harness`], answered by `mock`.
async fn harness_with(mock: MockApi) -> Harness {
    let dir = tempfile::tempdir().unwrap();
    let db = AppDb::new(db::open(dir.path().join("z.db")).await.unwrap());
    let events = Arc::new(FakeEvents::default());
    let markers = Arc::new(FakeMarkers::default());
    let controller = SyncController::new("device-1", events.clone(), markers.clone());
    Harness {
        _dir: dir,
        db,
        mock,
        tokens: Arc::new(FakeTokens::new()),
        events,
        markers,
        controller,
    }
}

/// [`harness`], over a database handle without the SDK's actors — what
/// the app runs on when its database could not be opened (`open_stand_in`):
/// every read and write works, but sync cannot be connected.
async fn harness_that_cannot_connect() -> Harness {
    let mut h = harness(false).await;
    let opened = db::open(h._dir.path().join("no-actors.db")).await.unwrap();
    h.db = AppDb::new(db::Opened {
        db: opened.db,
        tasks: Vec::new(),
    });
    h
}

fn session(api_url: &str) -> Session {
    Session {
        endpoint: "http://logto.invalid".into(),
        client_id: "app".into(),
        subject: "user-1".into(),
        email: None,
        name: None,
        refresh_token: "refresh".into(),
        resource: Some("https://api.invalid".into()),
        api_url: Some(api_url.into()),
    }
}

impl Harness {
    fn session(&self) -> Session {
        session(&self.mock.base)
    }

    /// Somebody else, signed in on the same data server.
    fn other_session(&self) -> Session {
        Session {
            subject: "user-2".into(),
            ..self.session()
        }
    }

    async fn prepare(&self) -> Result<Prepared, String> {
        self.controller
            .prepare(&self.db, self.tokens.clone(), &self.session())
            .await
    }

    async fn enable(&self, choice: FirstRunChoice) -> Result<(), String> {
        self.controller
            .enable(&self.db, self.tokens.clone(), &self.session(), choice)
            .await
    }

    async fn resume(&self) -> Result<bool, String> {
        self.controller
            .resume(&self.db, self.tokens.clone(), Some(&self.session()), None)
            .await
    }

    async fn write<T>(&self, f: impl FnOnce(&Connection) -> T) -> T {
        self.db.write(|c| Ok(f(c))).await.unwrap()
    }

    async fn count(&self, sql: &str) -> i64 {
        let sql = sql.to_string();
        self.write(move |c| c.query_row(&sql, [], |r| r.get(0)).unwrap())
            .await
    }

    async fn queue_len(&self) -> i64 {
        self.count("SELECT count(*) FROM ps_crud").await
    }

    async fn synced_rows(&self) -> i64 {
        self.write(|c| {
            SYNCED_TABLES
                .iter()
                .map(|t| {
                    c.query_row(&format!("SELECT count(*) FROM {t}"), [], |r| {
                        r.get::<_, i64>(0)
                    })
                    .unwrap()
                })
                .sum()
        })
        .await
    }

    async fn triggers_installed(&self) -> bool {
        self.write(|c| triggers::installed(c).unwrap()).await
    }

    async fn first_sync_pending(&self) -> bool {
        self.write(|c| self.controller.first_sync_pending(c).unwrap())
            .await
    }

    async fn queued(&self) -> Vec<Value> {
        self.write(|c| {
            let mut stmt = c.prepare("SELECT data FROM ps_crud ORDER BY id").unwrap();
            let rows = stmt.query_map([], |r| r.get::<_, String>(0)).unwrap();
            rows.map(|d| serde_json::from_str(&d.unwrap()).unwrap())
                .collect()
        })
        .await
    }

    async fn rejections(&self) -> Vec<rejections::Rejection> {
        self.write(|c| rejections::list(c, true).unwrap()).await
    }

    /// Stands in for a device that has synced: PowerSync remembers a
    /// bucket, which `powersync_clear` must forget.
    async fn simulate_synced_state(&self) {
        self.write(|c| {
            c.execute("INSERT INTO ps_buckets (name) VALUES ('user_data')", [])
                .unwrap();
        })
        .await;
        assert_eq!(self.count("SELECT count(*) FROM ps_buckets").await, 1);
    }

    /// Stands in for a device that has applied at least one full checkpoint:
    /// writes the same `ps_sync_state` row `powersync_core`'s `mark_completed`
    /// would (see `first_sync_pending`'s doc), which `has_completed_a_sync`
    /// reads and `powersync_clear` forgets.
    async fn simulate_completed_sync(&self) {
        self.write(|c| {
            c.execute(
                "INSERT INTO ps_sync_state (priority, last_synced_at) VALUES (?1, ?2)",
                rusqlite::params![i32::MAX as i64, 1_700_000_000_000_000_i64],
            )
            .unwrap();
        })
        .await;
    }
}

fn workspace(name: &str) -> NewWorkspace {
    NewWorkspace {
        name: name.into(),
        color: "#123456".into(),
        icon: String::new(),
        organization_id: None,
        hourly_rate_cents: None,
        currency: "EUR".into(),
        sort_order: 0,
    }
}

/// A workspace, a client, a project and a task: four synced rows.
fn seed_rows(c: &Connection) -> i64 {
    let ws = db::create_workspace(c, workspace("Consulting")).unwrap();
    let client = db::create_client(
        c,
        NewClient {
            workspace_id: ws.id.clone(),
            name: "Acme".into(),
            color: "#ff0000".into(),
            icon: String::new(),
            hourly_rate_cents: None,
            currency: "EUR".into(),
            lexware_contact_id: None,
            tax_type: "net".into(),
            tax_rate_percentage: 19.0,
            goals: vec![],
        },
    )
    .unwrap();
    let project = db::create_project(
        c,
        NewProject {
            workspace_id: ws.id.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(client.id),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    db::create_task(
        c,
        NewTask {
            project_id: project.id,
            title: "Ship it".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    4
}

/// The workspace `App.vue`'s `ensureDefault` creates on a fresh install.
fn seed_default_workspace(c: &Connection) {
    db::create_workspace(c, workspace("My Workspace")).unwrap();
}

/// Sync on after an upload-and-merge of four rows, which are all still
/// waiting in the queue (the mock never accepts an upload).
async fn enabled_with_pending(h: &Harness) -> i64 {
    h.write(|c| {
        seed_rows(c);
    })
    .await;
    h.enable(FirstRunChoice::UploadLocal).await.unwrap();
    let n = h.queue_len().await;
    assert_eq!(n, 4);
    n
}

#[tokio::test]
async fn an_unchanged_view_is_emitted_once() {
    let h = harness(false).await;
    let view = status_view(
        &StatusSnapshot {
            connected: true,
            active: true,
            ..Default::default()
        },
        1,
        0,
        false,
        None,
    );

    h.controller.shared.publish(view.clone());
    h.controller.shared.publish(view.clone());
    h.controller.shared.publish(SyncStatusView {
        pending: 2,
        ..view.clone()
    });

    let statuses = h.events.statuses.lock().unwrap().clone();
    assert_eq!(statuses.len(), 2);
    assert_eq!(statuses[0], view);
    assert_eq!(statuses[1].pending, 2);
    assert_eq!(h.controller.latest_status().pending, 2);
    assert_eq!(h.events.applied.load(Ordering::SeqCst), 0);
}

#[test]
fn the_status_starts_off() {
    let c = SyncController::new(
        "d",
        Arc::new(FakeEvents::default()),
        Arc::new(FakeMarkers::default()),
    );
    assert_eq!(c.latest_status().state, SyncState::Off);
}

/// **Canary: confirms `AppDb::close` cannot finish once sync has connected
/// during this process.** This is why `set_db_path` (`commands.rs`) does not
/// move the database in-session — it only records `knorky.pendingDbMove` and
/// defers the real move to the next launch (`lib.rs`'s `apply_pending_move`,
/// run before anything is opened, so there is no live connector to leak).
///
/// The cause, read from the vendored source: `powersync` 0.0.7's `DownloadActor`
/// (`sync/download/actor.rs`) sets `self.options = Some(options)` on every
/// `Connect` and never clears it — not on `Disconnect`, not anywhere in the
/// file — unlike the upload actor, which correctly drops its connected state
/// (and the connector with it). That retained `SyncOptions` holds our
/// connector, which holds a full `PowerSyncDatabase` clone, which keeps the
/// actor's own coordinator channel — and so the actor task itself — alive
/// forever. `close`'s actor-shutdown wait can never see the other side of
/// that cycle. `close_within` is used directly (with a short timeout, via
/// `pub(crate)`) instead of `close` so this test does not have to sit out
/// the real, several-second one.
///
/// If a `powersync` upgrade fixes this, this test starts failing — which is
/// the point: it is the signal that an in-session move is possible again.
#[tokio::test]
async fn close_cannot_finish_once_sync_has_connected_powersync_0_0_7_canary() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert!(h.controller.inner.lock().await.connected);

    {
        let mut state = h.controller.inner.lock().await;
        h.controller.halt(&mut state, &h.db).await.unwrap();
    }
    assert!(
        !h.controller.inner.lock().await.connected,
        "halted cleanly before attempting to close"
    );

    let err =
        h.db.close_within(Duration::from_millis(200))
            .await
            .unwrap_err();
    // Specifically the actor-timeout path, not just any "still in use" — the
    // checkpoint itself has nothing contending with it here, so a match on
    // the generic phrase alone could equally mean the checkpoint failed for
    // an unrelated reason and prove nothing about the leak this canary
    // exists to catch.
    assert!(
        err.contains("background task did not stop in time"),
        "{err}"
    );
}

#[tokio::test]
async fn clear_pause_resets_both_the_marker_and_the_live_flag() {
    let h = harness(false).await;
    h.markers.set_paused_for(Some(PROTOCOL));
    h.controller.shared.paused.store(true, Ordering::SeqCst);

    h.controller.clear_pause();

    assert_eq!(h.markers.paused_for(), None);
    assert!(!h.controller.shared.paused.load(Ordering::SeqCst));
}
