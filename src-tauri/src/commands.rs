use tauri::State;

use crate::db::{self, DbPath};
use crate::db_handle::AppDb;
use crate::models::*;

type R<T> = Result<T, String>;

#[tauri::command]
pub async fn list_workspaces(state: State<'_, AppDb>) -> R<Vec<Workspace>> {
    state.read(db::list_workspaces).await
}
#[tauri::command]
pub async fn list_all_workspaces(state: State<'_, AppDb>) -> R<Vec<Workspace>> {
    state.read(db::list_all_workspaces).await
}
#[tauri::command]
pub async fn create_workspace(state: State<'_, AppDb>, input: NewWorkspace) -> R<Workspace> {
    state.write(|c| db::create_workspace(c, input)).await
}
#[tauri::command]
pub async fn update_workspace(
    state: State<'_, AppDb>,
    workspace: Workspace,
    baseline: Workspace,
) -> R<Workspace> {
    state
        .write(|c| db::update_workspace(c, workspace, baseline))
        .await
}
#[tauri::command]
pub async fn archive_workspace(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::archive_workspace(c, &id)).await
}
#[tauri::command]
pub async fn delete_workspace(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::delete_workspace(c, &id)).await
}

#[tauri::command]
pub async fn list_clients(state: State<'_, AppDb>) -> R<Vec<Client>> {
    state.read(db::list_clients).await
}
#[tauri::command]
pub async fn list_all_clients(state: State<'_, AppDb>) -> R<Vec<Client>> {
    state.read(db::list_all_clients).await
}
#[tauri::command]
pub async fn create_client(state: State<'_, AppDb>, input: NewClient) -> R<Client> {
    state.write(|c| db::create_client(c, input)).await
}
#[tauri::command]
pub async fn update_client(state: State<'_, AppDb>, client: Client, baseline: Client) -> R<Client> {
    state
        .write(|c| db::update_client(c, client, baseline))
        .await
}
#[tauri::command]
pub async fn archive_client(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::archive_client(c, &id)).await
}

#[tauri::command]
pub async fn delete_client(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::delete_client(c, &id)).await
}

#[tauri::command]
pub async fn list_projects(state: State<'_, AppDb>) -> R<Vec<Project>> {
    state.read(db::list_projects).await
}
#[tauri::command]
pub async fn list_all_projects(state: State<'_, AppDb>) -> R<Vec<Project>> {
    state.read(db::list_all_projects).await
}
#[tauri::command]
pub async fn create_project(state: State<'_, AppDb>, input: NewProject) -> R<Project> {
    state.write(|c| db::create_project(c, input)).await
}
#[tauri::command]
pub async fn update_project(
    state: State<'_, AppDb>,
    project: Project,
    baseline: Project,
) -> R<Project> {
    state
        .write(|c| db::update_project(c, project, baseline))
        .await
}
#[tauri::command]
pub async fn archive_project(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::archive_project(c, &id)).await
}

#[tauri::command]
pub async fn list_tasks(state: State<'_, AppDb>, filter: Option<TaskFilter>) -> R<Vec<Task>> {
    let f = filter.unwrap_or(TaskFilter {
        project_id: None,
        include_done: false,
    });
    state.read(|c| db::list_tasks(c, f)).await
}
#[tauri::command]
pub async fn create_task(state: State<'_, AppDb>, input: NewTask) -> R<Task> {
    state.write(|c| db::create_task(c, input)).await
}
#[tauri::command]
pub async fn update_task(state: State<'_, AppDb>, task: Task, baseline: Task) -> R<Task> {
    state.write(|c| db::update_task(c, task, baseline)).await
}
#[tauri::command]
pub async fn update_tasks(state: State<'_, AppDb>, pairs: Vec<(Task, Task)>) -> R<Vec<Task>> {
    state.write(|c| db::update_tasks(c, pairs)).await
}
#[tauri::command]
pub async fn set_task_done(state: State<'_, AppDb>, id: String, done: bool) -> R<()> {
    state.write(|c| db::set_task_done(c, &id, done)).await
}

#[tauri::command]
pub async fn create_task_from_issue(
    state: State<'_, AppDb>,
    input: NewTask,
    link: NewTaskLink,
) -> R<Task> {
    state
        .write(|c| db::create_task_from_issue(c, input, link))
        .await
}
#[tauri::command]
pub async fn link_task(state: State<'_, AppDb>, task_id: String, link: NewTaskLink) -> R<TaskLink> {
    state.write(|c| db::link_task(c, &task_id, link)).await
}
#[tauri::command]
pub async fn get_task_link(state: State<'_, AppDb>, task_id: String) -> R<Option<TaskLink>> {
    state.read(|c| db::get_task_link(c, &task_id)).await
}
#[tauri::command]
pub async fn get_task_link_by_external(
    state: State<'_, AppDb>,
    source: String,
    external_id: String,
) -> R<Option<TaskLink>> {
    state
        .read(|c| db::get_task_link_by_external(c, &source, &external_id))
        .await
}
#[tauri::command]
pub async fn list_task_links(state: State<'_, AppDb>) -> R<Vec<TaskLink>> {
    state.read(db::list_task_links).await
}

#[tauri::command]
pub async fn create_entry(state: State<'_, AppDb>, input: NewEntry) -> R<TimeEntry> {
    state.write(|c| db::create_entry(c, input)).await
}
#[tauri::command]
pub async fn start_timer(
    state: State<'_, AppDb>,
    task_id: String,
    note: String,
    device_id: String,
) -> R<TimeEntry> {
    state
        .write(|c| db::start_timer(c, &task_id, &note, &device_id))
        .await
}
#[tauri::command]
pub async fn stop_timer(
    state: State<'_, AppDb>,
    id: String,
    duration_ms: i64,
    device_id: String,
) -> R<TimeEntry> {
    state
        .write(|c| db::stop_timer(c, &id, duration_ms, &device_id))
        .await
}
#[tauri::command]
pub async fn set_entry_duration(
    state: State<'_, AppDb>,
    id: String,
    duration_ms: i64,
    device_id: String,
) -> R<TimeEntry> {
    state
        .write(|c| db::set_entry_duration(c, &id, duration_ms, &device_id))
        .await
}
/// Take over banking an entry whose owner has gone quiet. See
/// `db::claim_running_entry` for the staleness rule.
#[tauri::command]
pub async fn claim_running_entry(
    state: State<'_, AppDb>,
    id: String,
    device_id: String,
) -> R<TimeEntry> {
    state
        .write(|c| db::claim_running_entry(c, &id, &device_id))
        .await
}
#[tauri::command]
pub async fn get_running_entries(state: State<'_, AppDb>) -> R<Vec<TimeEntry>> {
    state.read(db::get_running_entries).await
}
#[tauri::command]
pub async fn list_entries(state: State<'_, AppDb>, filter: DateRange) -> R<Vec<TimeEntry>> {
    state.read(|c| db::list_entries(c, filter)).await
}
#[tauri::command]
pub async fn list_entries_by_task(state: State<'_, AppDb>, task_id: String) -> R<Vec<TimeEntry>> {
    state.read(|c| db::list_entries_by_task(c, &task_id)).await
}
#[tauri::command]
pub async fn update_entry(
    state: State<'_, AppDb>,
    id: String,
    patch: EntryPatch,
    baseline: EntryPatch,
) -> R<TimeEntry> {
    state
        .write(|c| db::update_entry(c, &id, patch, baseline))
        .await
}
#[tauri::command]
pub async fn delete_entry(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::delete_entry(c, &id)).await
}

#[tauri::command]
pub async fn search(state: State<'_, AppDb>, query: String) -> R<Vec<SearchResult>> {
    state.read(|c| db::search(c, &query)).await
}
#[tauri::command]
pub async fn list_tags(state: State<'_, AppDb>) -> R<Vec<Tag>> {
    state.read(db::list_tags).await
}
#[tauri::command]
pub async fn list_all_tags(state: State<'_, AppDb>) -> R<Vec<Tag>> {
    state.read(db::list_all_tags).await
}
#[tauri::command]
pub async fn create_tag(state: State<'_, AppDb>, input: NewTag) -> R<Tag> {
    state.write(|c| db::create_tag(c, input)).await
}
#[tauri::command]
pub async fn update_tag(state: State<'_, AppDb>, tag: Tag, baseline: Tag) -> R<Tag> {
    state.write(|c| db::update_tag(c, tag, baseline)).await
}
#[tauri::command]
pub async fn archive_tag(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::archive_tag(c, &id)).await
}
#[tauri::command]
pub async fn delete_tag(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::delete_tag(c, &id)).await
}

#[tauri::command]
pub async fn list_saved_views(state: State<'_, AppDb>) -> R<Vec<SavedView>> {
    state.read(db::list_saved_views).await
}
#[tauri::command]
pub async fn create_saved_view(state: State<'_, AppDb>, input: NewSavedView) -> R<SavedView> {
    state.write(|c| db::create_saved_view(c, input)).await
}
#[tauri::command]
pub async fn update_saved_view(
    state: State<'_, AppDb>,
    view: SavedView,
    baseline: SavedView,
) -> R<SavedView> {
    state
        .write(|c| db::update_saved_view(c, view, baseline))
        .await
}
#[tauri::command]
pub async fn delete_saved_view(state: State<'_, AppDb>, id: String) -> R<()> {
    state.write(|c| db::delete_saved_view(c, &id)).await
}

#[tauri::command]
pub async fn list_invoice_exports(
    state: State<'_, AppDb>,
    client_id: Option<String>,
) -> R<Vec<InvoiceExport>> {
    state
        .read(|c| db::list_invoice_exports(c, client_id.as_deref()))
        .await
}

#[tauri::command]
pub async fn create_invoice_export(
    state: State<'_, AppDb>,
    input: NewInvoiceExport,
) -> R<InvoiceExport> {
    state.write(|c| db::create_invoice_export(c, input)).await
}

/// Quit the whole app (bypasses close-to-tray) from the window menu.
#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// Open the OS emoji panel by simulating Win+. (Windows only). The picked emoji
/// is inserted into the currently focused input.
#[tauri::command]
pub fn open_emoji_picker() {
    #[cfg(windows)]
    unsafe {
        use winapi::um::winuser::{keybd_event, KEYEVENTF_KEYUP, VK_LWIN};
        const VK_OEM_PERIOD: u8 = 0xBE;
        let win = VK_LWIN as u8;
        keybd_event(win, 0, 0, 0);
        keybd_event(VK_OEM_PERIOD, 0, 0, 0);
        keybd_event(VK_OEM_PERIOD, 0, KEYEVENTF_KEYUP, 0);
        keybd_event(win, 0, KEYEVENTF_KEYUP, 0);
    }
}

/// Danger Zone: permanently delete all data (hard delete of every table).
#[tauri::command]
pub async fn wipe_all_data(state: State<'_, AppDb>) -> R<()> {
    state.write(db::wipe_all_data).await
}

/// Dev tool: drop and recreate every table from the canonical schema. Destroys ALL data.
#[tauri::command]
pub async fn rebuild_database(
    state: State<'_, AppDb>,
    sync: State<'_, crate::sync::controller::SyncController>,
    force: Option<bool>,
) -> R<()> {
    // The controller disconnects first, so a checkpoint or upload already in
    // flight cannot land in the middle of the drop. While sync is on it also
    // forgets the server's state, or the empty file would believe it is fully
    // synced; changes still waiting to upload refuse the rebuild with
    // `PENDING:<n>` unless `force`, which keeps them in the rejection list.
    sync.rebuild(&state, force.unwrap_or(false))
        .await
        .map_err(|e| e.to_string())
}

/// Show the running-indicator badge (a colored circle with text, rendered in the
/// webview) as the taskbar overlay icon; pass rgba=None to clear it (Windows only).
#[tauri::command]
pub fn set_overlay_badge(window: tauri::WebviewWindow, rgba: Option<Vec<u8>>, size: u32) -> R<()> {
    #[cfg(target_os = "windows")]
    {
        match rgba {
            Some(buf) if size > 0 => {
                let img = tauri::image::Image::new_owned(buf, size, size);
                window
                    .set_overlay_icon(Some(img))
                    .map_err(|e| e.to_string())?;
            }
            _ => window.set_overlay_icon(None).map_err(|e| e.to_string())?,
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&window, rgba, size); // overlay icons are Windows-only; no-op elsewhere
    }
    Ok(())
}

/// Why the database could not be opened, or `None` on a healthy launch.
#[tauri::command]
pub fn db_error(state: State<db::DbError>) -> Option<String> {
    state.reason()
}

/// This machine's stable id (see `ensure_device_id` in lib.rs). Generated once
/// on first launch and never replaced, so a running entry this device owns is
/// never orphaned by a fresh id on a later launch.
#[tauri::command]
pub fn device_id(state: State<crate::DeviceId>) -> String {
    state.0.clone()
}

/// Current on-disk path of the SQLite database.
#[tauri::command]
pub fn get_db_path(dbpath: State<DbPath>) -> R<String> {
    let p = dbpath.0.lock().map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().to_string())
}

/// What `set_db_path` returns: the path the frontend should show, and
/// whether a restart is needed to actually move there.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetDbPathResult {
    /// The path shown to the user: the new one when a move is scheduled, the
    /// unchanged current one when the folder was already it.
    pub path: String,
    /// `true` when a move is scheduled but has not happened yet — the
    /// frontend must tell the user to restart Knorky to finish it.
    pub pending_restart: bool,
}

/// What `set_db_path` does before persisting anything: refuse a target that
/// already holds a database, recognise a same-folder no-op, or hand back the
/// path to schedule a move to. Pure over paths (`db_target_is_taken` reads
/// the filesystem but touches no Tauri state), so it is testable without a
/// running app — see `set_db_path_tests`.
#[derive(Debug)]
enum DbPathDecision {
    /// `folder` is where the database already is; nothing to schedule.
    Same,
    /// Schedule a move to this path.
    Move(std::path::PathBuf),
}

fn decide_db_path_move(folder: &str, current: &std::path::Path) -> R<DbPathDecision> {
    let new_path = std::path::Path::new(folder).join(crate::identity::DB_FILE_NAME);
    if new_path == current {
        return Ok(DbPathDecision::Same);
    }
    if db::db_target_is_taken(&new_path) {
        return Err("A database file already exists in that folder.".into());
    }
    Ok(DbPathDecision::Move(new_path))
}

/// `knorky.pendingDbMove` in `settings.json`: the path `set_db_path` has
/// scheduled a move to, applied by `lib.rs`'s `apply_pending_move` at the
/// next launch, before anything is opened.
pub(crate) const PENDING_DB_MOVE_KEY: &str = crate::identity::setting_key!("pendingDbMove");

/// Where `set_db_path`'s deferred-move bookkeeping lives: `knorky.pendingDbMove`,
/// and — once a move actually lands — `knorky.dbPath`. A trait, like the
/// sync controller's `SyncMarkers`, so `set_db_path`'s decision logic is
/// testable without a running Tauri app (`set_db_path_tests::FakeDbPathStore`).
/// The real implementation is `lib.rs`'s `StoreDbPathStore`, managed as
/// `Arc<dyn DbPathStore>` so `set_db_path` and `apply_pending_move` share it.
pub trait DbPathStore: Send + Sync {
    fn pending_move(&self) -> Option<std::path::PathBuf>;
    fn schedule_move(&self, target: &std::path::Path);
    /// Clears `knorky.pendingDbMove` without touching `knorky.dbPath` — for
    /// `set_db_path`'s `Same` decision (undoing a scheduled move; nothing
    /// moved) and for a deferred move that was attempted and failed (nothing
    /// to persist there either — see `commit_completed_move` for the success
    /// side, which folds both writes into one `save`).
    fn clear_pending_move(&self);
    /// A deferred move that succeeded: persists `knorky.dbPath = new_path`
    /// and clears `knorky.pendingDbMove`, in one `save` where possible,
    /// ordered so the new path is durable first — a crash between the two
    /// writes must never leave the old path recorded as current while the
    /// pending flag is already gone, which would try to open the (now-empty)
    /// old location on the next launch with nothing left pointing at where
    /// the data actually is.
    fn commit_completed_move(&self, new_path: &std::path::Path);
}

/// Schedule moving the database into `folder` (as `knorky.db`) on the next
/// launch, and persist the choice.
///
/// The move is not done in-session (close the database, rename it, reopen it
/// there): once sync has ever connected in this process, `AppDb::close`
/// cannot finish — see the sync controller's `powersync` canary test for the
/// cause. Applying it at the next launch (`lib.rs`'s `apply_pending_move`,
/// run before anything is opened) avoids the problem entirely.
///
/// Choosing the current folder again (`DbPathDecision::Same`) clears a
/// previously scheduled move instead of leaving it to fire later on top of
/// whatever the user actually meant — the only way to undo one, since there
/// is no separate "cancel" affordance.
#[tauri::command]
pub async fn set_db_path(
    store: State<'_, std::sync::Arc<dyn DbPathStore>>,
    dbpath: State<'_, DbPath>,
    folder: String,
) -> R<SetDbPathResult> {
    let current = dbpath.0.lock().map_err(|e| e.to_string())?.clone();
    set_db_path_with(store.as_ref(), &current, &folder)
}

/// `set_db_path`'s decision and its dispatch to `store`, without the Tauri
/// command wrapper around it — this is what `set_db_path_tests` actually
/// exercises, with a `FakeDbPathStore` standing in for `lib.rs`'s real one.
fn set_db_path_with(
    store: &dyn DbPathStore,
    current: &std::path::Path,
    folder: &str,
) -> R<SetDbPathResult> {
    match decide_db_path_move(folder, current)? {
        DbPathDecision::Same => {
            store.clear_pending_move();
            Ok(SetDbPathResult {
                path: current.to_string_lossy().to_string(),
                pending_restart: false,
            })
        }
        DbPathDecision::Move(new_path) => {
            std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
            store.schedule_move(&new_path);
            Ok(SetDbPathResult {
                path: new_path.to_string_lossy().to_string(),
                pending_restart: true,
            })
        }
    }
}

/// The database move scheduled for the next launch, if any — so a settings
/// page that unmounts and remounts (navigating away and back) can still show
/// "moving to `<path>` at next restart" instead of losing that the moment its
/// own component state resets. The same fact `lib.rs`'s `apply_pending_move`
/// reads and then clears at launch, seen from the *other* side of a restart.
#[tauri::command]
pub fn pending_db_move(store: State<'_, std::sync::Arc<dyn DbPathStore>>) -> Option<String> {
    store
        .pending_move()
        .map(|p| p.to_string_lossy().to_string())
}

/// What a deferred database move (recorded by `set_db_path`, applied by
/// `lib.rs`'s `apply_pending_move` at the previous launch) came to, if it
/// did not succeed outright. `None` on a healthy launch, or when nothing was
/// pending, or it succeeded. Read once by the frontend at launch via
/// `db_move_result`, which renders it through one of two i18n messages
/// (`settings.dbMoveFailed` / `settings.dbMoveStuck`) rather than showing a
/// raw backend string — the detail (why it failed) is logged, not shipped
/// to the frontend.
pub struct DbMoveResult(pub std::sync::Mutex<Option<DbMoveResultView>>);

impl DbMoveResult {
    pub fn view(&self) -> Option<DbMoveResultView> {
        // A poisoned lock is treated the same as "nothing to report": unlike
        // `DbError` (which gates whether the database can be trusted at
        // all), a lost move-result message only means a one-time notice does
        // not appear — never a reason to distrust data that already opened.
        self.0.lock().ok().and_then(|g| g.clone())
    }
}

/// The frontend's view of a deferred move that did not succeed outright.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbMoveResultView {
    pub path: String,
    /// `true` when the database actually ended up at `path` — it could not
    /// be opened there, and could not be moved back either, so Knorky now
    /// uses it there rather than inventing an empty one at the old location.
    /// `false` for the ordinary case: the move failed and `path` names only
    /// what it failed to reach; nothing changed.
    pub stuck: bool,
}

/// What the previous launch's deferred database move came to, if it did not
/// succeed outright — `None` when there was nothing pending, or it did.
#[tauri::command]
pub fn db_move_result(state: State<DbMoveResult>) -> Option<DbMoveResultView> {
    state.view()
}

/// What a launch that could neither finish a move nor reopen the database
/// where it was says. Shared with `lib.rs`'s `apply_pending_move` — the same
/// double failure, whether it happens in a command or at startup.
pub(crate) fn reopen_failed_message(e: &str, current: &std::path::Path, reopen: &str) -> String {
    format!(
        "{e} {app} could also not reopen the database at {}: {reopen} \
         Your data is still there; please restart {app}.",
        current.display(),
        app = crate::identity::APP_NAME,
    )
}

/// Composite the running-indicator badge onto the system-tray icon (or revert
/// to the plain icon when rgba=None).
#[tauri::command]
pub fn set_tray_running(app: tauri::AppHandle, rgba: Option<Vec<u8>>, size: u32) -> R<()> {
    let badge = match rgba {
        Some(buf) if size > 0 => Some((buf, size)),
        _ => None,
    };
    crate::tray::set_running(&app, badge).map_err(|e| e.to_string())
}

/// Update the taskbar thumbnail-toolbar button (play <-> stop) for the running state.
#[tauri::command]
pub fn thumbbar_update(window: tauri::WebviewWindow, running: bool) -> R<()> {
    #[cfg(target_os = "windows")]
    crate::thumbbar::post_update(&window, running);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&window, running);
    }
    Ok(())
}

const KEYRING_SERVICE: &str = crate::identity::APP_IDENTIFIER;

/// Prefix that flags a keyring error string as "no credential store on this
/// machine" (`keyring::Error::NoStorageAccess`) so the TS side
/// (`src/integrations/secrets.ts`) can raise `SecretUnavailableError` without
/// guessing from prose. Every other `keyring::Error` variant — e.g.
/// `PlatformFailure` (a locked keychain, a denied prompt) — is a real failure
/// and must surface as itself, not get misclassified as "unavailable".
const UNAVAILABLE_MARKER: &str = "secret-store-unavailable: ";

fn map_keyring_err(e: keyring::Error) -> String {
    match e {
        keyring::Error::NoStorageAccess(inner) => format!("{UNAVAILABLE_MARKER}{inner}"),
        other => other.to_string(),
    }
}

/// Read a secret from the OS credential store (Windows Credential Manager /
/// macOS Keychain / Linux Secret Service). `None` means no entry, not an error.
#[tauri::command]
pub fn secret_get(account: String) -> R<Option<String>> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account).map_err(map_keyring_err)?;
    match entry.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(map_keyring_err(e)),
    }
}

/// Store a secret in the OS credential store. Errors (rather than falling back
/// to a plaintext file) when no credential store backend is available.
#[tauri::command]
pub fn secret_set(account: String, value: String) -> R<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account).map_err(map_keyring_err)?;
    entry.set_password(&value).map_err(map_keyring_err)
}

/// Remove a secret from the OS credential store. Deleting an already-absent
/// entry is not an error.
#[tauri::command]
pub fn secret_delete(account: String) -> R<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account).map_err(map_keyring_err)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(map_keyring_err(e)),
    }
}

/// Open keymap.json in the OS default handler so the user can hand-edit it.
#[tauri::command]
pub fn open_keymap_file(app: tauri::AppHandle) -> R<()> {
    use tauri::Manager;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("keymap.json");
    if !path.exists() {
        std::fs::write(&path, "[]\n").map_err(|e| e.to_string())?;
    }
    let path = path.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("cmd")
        .args(["/C", "start", "", &path])
        .spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(&path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(&path).spawn();

    result.map(|_| ()).map_err(|e| e.to_string())
}

// ----- Automatic backups -----
//
// The frontend picks the folder at runtime, which the @tauri-apps/plugin-fs
// scope cannot express, so backup file I/O lives here instead. Every name the
// frontend supplies is checked by `safe_backup_name` first: the delete command
// in particular takes a list straight from the renderer, so a bare filename
// with no separators and a .json suffix is the only thing it will act on.

/// One backup file as the rotation logic in src/utils/spBackupFile.ts sees it.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFileMeta {
    pub file_name: String,
    /// Epoch milliseconds.
    pub mtime: i64,
}

/// Reject anything that is not a plain `*.json` filename in the target folder.
fn safe_backup_name(name: &str) -> R<()> {
    let bad = name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains(':')
        || name.contains('\0')
        || name == "."
        || name == ".."
        || !name.to_ascii_lowercase().ends_with(".json");
    if bad {
        return Err(format!("Refused unsafe backup file name: {name}"));
    }
    Ok(())
}

fn mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// List the `*.json` files in `folder`. A missing folder is not an error — it
/// simply has no backups yet.
#[tauri::command]
pub fn list_backup_files(folder: String) -> R<Vec<BackupFileMeta>> {
    let dir = std::path::Path::new(&folder);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue, // skip entries we cannot stat rather than failing the run
        };
        let file_name = entry.file_name().to_string_lossy().to_string();
        if safe_backup_name(&file_name).is_err() {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) if m.is_file() => m,
            _ => continue,
        };
        out.push(BackupFileMeta {
            file_name,
            mtime: mtime_ms(&meta),
        });
    }
    Ok(out)
}

/// Write `contents` to `folder/file_name`, creating the folder if needed.
/// Returns the full path written.
#[tauri::command]
pub fn write_backup_file(folder: String, file_name: String, contents: String) -> R<String> {
    safe_backup_name(&file_name)?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = std::path::Path::new(&folder).join(&file_name);
    // Write to a sibling temp file first, then rename: a crash mid-write leaves
    // the previous backup intact instead of a truncated one.
    let tmp = std::path::Path::new(&folder).join(format!("{file_name}.part"));
    std::fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(path.to_string_lossy().to_string())
}

/// Delete the named backups from `folder`. Returns how many were removed;
/// a file that is already gone counts as removed.
#[tauri::command]
pub fn delete_backup_files(folder: String, file_names: Vec<String>) -> R<usize> {
    // Vet the whole list before deleting anything, so one bad name cannot leave
    // the folder half-rotated.
    for name in &file_names {
        safe_backup_name(name)?;
    }
    let dir = std::path::Path::new(&folder);
    let mut removed = 0;
    for name in &file_names {
        let path = dir.join(name);
        match std::fs::remove_file(&path) {
            Ok(()) => removed += 1,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => removed += 1,
            Err(e) => return Err(format!("Could not delete {name}: {e}")),
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod set_db_path_tests {
    use super::*;

    #[test]
    fn the_reopen_failure_message_reads_as_one_sentence_run() {
        let msg = reopen_failed_message(
            "Could not move it.",
            &std::path::Path::new("C:/data").join(crate::identity::DB_FILE_NAME),
            "file is locked.",
        );
        assert!(!msg.contains("  "), "stray whitespace in: {msg:?}");
        assert!(
            msg.contains("file is locked. Your data is still there"),
            "{msg}"
        );
    }

    #[test]
    fn choosing_the_current_folder_again_is_a_no_op() {
        let current = &std::path::Path::new("/data").join(crate::identity::DB_FILE_NAME);
        let decision = decide_db_path_move("/data", current).unwrap();
        assert!(matches!(decision, DbPathDecision::Same));
    }

    #[test]
    fn a_free_target_is_scheduled_as_a_move() {
        let dir = tempfile::tempdir().unwrap();
        let current = &std::path::Path::new("/elsewhere").join(crate::identity::DB_FILE_NAME);
        let decision = decide_db_path_move(&dir.path().to_string_lossy(), current).unwrap();
        match decision {
            DbPathDecision::Move(path) => {
                assert_eq!(path, dir.path().join(crate::identity::DB_FILE_NAME))
            }
            DbPathDecision::Same => panic!("expected a move to be scheduled"),
        }
    }

    /// The refusal happens inside `decide_db_path_move`, before
    /// `set_db_path_with` can reach `store.schedule_move`. See
    /// `a_taken_target_is_refused_before_any_persisting_could_happen` for the
    /// end-to-end version through a fake store.
    #[test]
    fn a_taken_target_is_refused_by_the_pure_decision() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(crate::identity::DB_FILE_NAME),
            b"already here",
        )
        .unwrap();
        let current = &std::path::Path::new("/elsewhere").join(crate::identity::DB_FILE_NAME);

        let err = decide_db_path_move(&dir.path().to_string_lossy(), current).unwrap_err();

        assert!(err.contains("already exists"), "{err}");
    }

    #[test]
    fn a_taken_target_via_a_stale_wal_sidecar_is_also_refused() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path()
                .join(format!("{}-wal", crate::identity::DB_FILE_NAME)),
            b"stale wal",
        )
        .unwrap();
        let current = &std::path::Path::new("/elsewhere").join(crate::identity::DB_FILE_NAME);

        assert!(decide_db_path_move(&dir.path().to_string_lossy(), current).is_err());
    }

    // ---- set_db_path_with, through a fake DbPathStore ----

    #[derive(Default)]
    struct FakeDbPathStore {
        pending: std::sync::Mutex<Option<std::path::PathBuf>>,
        committed: std::sync::Mutex<Option<std::path::PathBuf>>,
    }

    impl FakeDbPathStore {
        fn with_pending(target: &str) -> Self {
            let store = Self::default();
            store.schedule_move(std::path::Path::new(target));
            store
        }
    }

    impl DbPathStore for FakeDbPathStore {
        fn pending_move(&self) -> Option<std::path::PathBuf> {
            self.pending.lock().unwrap().clone()
        }

        fn schedule_move(&self, target: &std::path::Path) {
            *self.pending.lock().unwrap() = Some(target.to_path_buf());
        }

        fn clear_pending_move(&self) {
            *self.pending.lock().unwrap() = None;
        }

        fn commit_completed_move(&self, new_path: &std::path::Path) {
            *self.committed.lock().unwrap() = Some(new_path.to_path_buf());
            *self.pending.lock().unwrap() = None;
        }
    }

    /// Choosing the current folder again is how a user undoes a move they
    /// scheduled by mistake — there is no other "cancel" affordance.
    #[test]
    fn choosing_the_current_folder_clears_a_previously_scheduled_move() {
        let store =
            FakeDbPathStore::with_pending(&format!("/elsewhere/{}", crate::identity::DB_FILE_NAME));
        let current = &std::path::Path::new("/data").join(crate::identity::DB_FILE_NAME);

        let result = set_db_path_with(&store, current, "/data").unwrap();

        assert!(!result.pending_restart);
        assert_eq!(
            store.pending_move(),
            None,
            "the scheduled move must be cancelled"
        );
    }

    #[test]
    fn scheduling_a_move_does_not_touch_any_other_pending_state() {
        let store = FakeDbPathStore::default();
        let current = &std::path::Path::new("/data").join(crate::identity::DB_FILE_NAME);
        let dir = tempfile::tempdir().unwrap();

        let result = set_db_path_with(&store, current, &dir.path().to_string_lossy()).unwrap();

        assert!(result.pending_restart);
        assert_eq!(
            store.pending_move(),
            Some(dir.path().join(crate::identity::DB_FILE_NAME))
        );
        assert_eq!(
            store.committed.lock().unwrap().clone(),
            None,
            "nothing is committed until launch"
        );
    }

    /// The end-to-end version of `a_taken_target_is_refused_by_the_pure_decision`:
    /// through `set_db_path_with` and a fake store, so "nothing was
    /// persisted" is actually observed, not inferred from `decide_db_path_move`
    /// alone.
    #[test]
    fn a_taken_target_is_refused_before_any_persisting_could_happen() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(crate::identity::DB_FILE_NAME),
            b"already here",
        )
        .unwrap();
        let store = FakeDbPathStore::default();
        let current = &std::path::Path::new("/elsewhere").join(crate::identity::DB_FILE_NAME);

        let err = set_db_path_with(&store, current, &dir.path().to_string_lossy()).unwrap_err();

        assert!(err.contains("already exists"), "{err}");
        assert_eq!(
            store.pending_move(),
            None,
            "a refusal must not schedule anything"
        );
    }
}

#[cfg(test)]
mod backup_tests {
    use super::*;

    /// A fresh empty directory under the OS temp dir, removed by `Drop`.
    struct TmpDir(std::path::PathBuf);
    impl TmpDir {
        fn new(tag: &str) -> Self {
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let p = std::env::temp_dir().join(format!("backup-test-{tag}-{nanos}"));
            std::fs::create_dir_all(&p).unwrap();
            Self(p)
        }
        fn s(&self) -> String {
            self.0.to_string_lossy().to_string()
        }
    }
    impl Drop for TmpDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn accepts_plain_json_names() {
        assert!(safe_backup_name("app-backup_2026-06-18_114546.json").is_ok());
        assert!(safe_backup_name("BACKUP.JSON").is_ok());
    }

    #[test]
    fn refuses_traversal_and_non_json() {
        for bad in [
            "",
            ".",
            "..",
            "../secrets.json",
            r"..\secrets.json",
            "sub/dir.json",
            r"sub\dir.json",
            r"C:\Windows\evil.json",
            "notes.txt",
            "backup.json.exe",
        ] {
            assert!(safe_backup_name(bad).is_err(), "should refuse {bad:?}");
        }
    }

    #[test]
    fn write_then_list_round_trips() {
        let dir = TmpDir::new("rt");
        let path = write_backup_file(dir.s(), "a.json".into(), "{\"x\":1}".into()).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"x\":1}");

        let listed = list_backup_files(dir.s()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].file_name, "a.json");
        assert!(listed[0].mtime > 0);
    }

    #[test]
    fn write_creates_a_missing_folder_and_leaves_no_temp_file() {
        let dir = TmpDir::new("mk");
        let nested = dir.0.join("deep").to_string_lossy().to_string();
        write_backup_file(nested.clone(), "a.json".into(), "{}".into()).unwrap();
        let names: Vec<_> = std::fs::read_dir(&nested)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(names, vec!["a.json".to_string()]);
    }

    #[test]
    fn write_overwrites_an_existing_backup() {
        let dir = TmpDir::new("ow");
        write_backup_file(dir.s(), "a.json".into(), "old".into()).unwrap();
        let path = write_backup_file(dir.s(), "a.json".into(), "new".into()).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), "new");
    }

    #[test]
    fn write_refuses_an_unsafe_name() {
        let dir = TmpDir::new("unsafe");
        assert!(write_backup_file(dir.s(), "../escape.json".into(), "{}".into()).is_err());
        assert!(!dir.0.parent().unwrap().join("escape.json").exists());
    }

    #[test]
    fn list_ignores_foreign_files_and_a_missing_folder() {
        let dir = TmpDir::new("ls");
        std::fs::write(dir.0.join("keep.json"), "{}").unwrap();
        std::fs::write(dir.0.join("notes.txt"), "hi").unwrap();
        std::fs::create_dir(dir.0.join("subdir.json")).unwrap(); // a directory, not a file

        let mut names: Vec<_> = list_backup_files(dir.s())
            .unwrap()
            .into_iter()
            .map(|f| f.file_name)
            .collect();
        names.sort();
        assert_eq!(names, vec!["keep.json".to_string()]);

        assert!(
            list_backup_files(dir.0.join("nope").to_string_lossy().to_string())
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn delete_removes_named_files_and_counts_absent_ones() {
        let dir = TmpDir::new("del");
        std::fs::write(dir.0.join("a.json"), "{}").unwrap();
        std::fs::write(dir.0.join("b.json"), "{}").unwrap();

        let n = delete_backup_files(dir.s(), vec!["a.json".into(), "gone.json".into()]).unwrap();
        assert_eq!(n, 2);
        assert!(!dir.0.join("a.json").exists());
        assert!(dir.0.join("b.json").exists());
    }

    #[test]
    fn delete_vets_every_name_before_touching_anything() {
        let dir = TmpDir::new("vet");
        std::fs::write(dir.0.join("a.json"), "{}").unwrap();

        // the good name comes first, but the bad one must abort the whole call
        assert!(delete_backup_files(dir.s(), vec!["a.json".into(), "../x.json".into()]).is_err());
        assert!(
            dir.0.join("a.json").exists(),
            "nothing should have been deleted"
        );
    }
}
