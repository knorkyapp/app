//! The Tauri commands the frontend calls to turn sync on and off, watch its
//! status, and work with rejected changes and history — thin wrappers around
//! [`SyncController`]. All async, all camelCase JSON, matching the rest of
//! the app's commands (`crate::commands`, `crate::auth::commands`).
//!
//! Nothing here decides anything: every command loads the current session (or
//! reports "not signed in"), then hands off to the controller or the
//! database. The controller's own tests already cover the transitions; these
//! are pinned only where the wire shape itself is worth pinning — the
//! `PENDING:<n>` convention `sync_disable`/`sync_reset` forward as-is, and the
//! three-word `choice` `sync_enable` reads.

use tauri::State;

use crate::auth::commands::blocking;
use crate::auth::session::Session;
use crate::auth::{AuthError, AuthState};
use crate::db_handle::AppDb;
use crate::sync::controller::{FirstRunChoice, Prepared, SyncController, SyncStatusView};
use crate::sync::diagnostics::SyncDiagnostics;
use crate::sync::http::{ApiError, ChangeRecord};
use crate::sync::rejections::{self, Rejection};

type R<T> = Result<T, String>;

/// The signed-in session, or "not signed in" — every command here needs one
/// before it can build an [`crate::sync::http::Api`] or touch the queue.
async fn current_session(auth: &AuthState) -> R<Session> {
    let store = auth.store.clone();
    let loaded = blocking(move || store.load())
        .await
        .map_err(|e| e.to_string())?;
    loaded.ok_or_else(|| AuthError::NotSignedIn.to_string())
}

/// The wire shape of [`FirstRunChoice`]: `"connect" | "upload" | "discard"`.
/// Kept separate from the controller's own enum so the two can diverge —
/// `FirstRunChoice` is not `Deserialize` on purpose, the same reasoning
/// `auth::commands::ConfigInput` gives for mirroring `Config`.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FirstRunChoiceInput {
    Connect,
    Upload,
    Discard,
}

impl From<FirstRunChoiceInput> for FirstRunChoice {
    fn from(choice: FirstRunChoiceInput) -> Self {
        match choice {
            FirstRunChoiceInput::Connect => FirstRunChoice::Connect,
            FirstRunChoiceInput::Upload => FirstRunChoice::UploadLocal,
            FirstRunChoiceInput::Discard => FirstRunChoice::DiscardLocal,
        }
    }
}

/// What a first sign-in needs to decide whether to ask the user.
#[tauri::command]
pub async fn sync_prepare(
    db: State<'_, AppDb>,
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
) -> R<Prepared> {
    let session = current_session(&auth).await?;
    sync.prepare(&db, auth.tokens.clone(), &session).await
}

/// Turns sync on after a first sign-in.
#[tauri::command]
pub async fn sync_enable(
    db: State<'_, AppDb>,
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
    choice: FirstRunChoiceInput,
) -> R<()> {
    let session = current_session(&auth).await?;
    sync.enable(&db, auth.tokens.clone(), &session, choice.into())
        .await
}

/// Sign-out's sync half: disconnect, remove the triggers, forget the
/// server's state. `force` keeps waiting changes as rejections instead of
/// refusing; an unforced refusal surfaces as `PENDING:<n>`.
///
/// The frontend calls this *before* `auth_sign_out` — see `lib.rs`.
#[tauri::command]
pub async fn sync_disable(
    db: State<'_, AppDb>,
    sync: State<'_, SyncController>,
    force: bool,
) -> R<()> {
    sync.disable(&db, force).await.map_err(|e| e.to_string())
}

/// Resync from the server: forget its state, keep the triggers and rows,
/// reconnect. Same `force`/`PENDING:<n>` convention as [`sync_disable`].
#[tauri::command]
pub async fn sync_reset(
    db: State<'_, AppDb>,
    sync: State<'_, SyncController>,
    force: bool,
) -> R<()> {
    sync.reset(&db, force).await.map_err(|e| e.to_string())
}

/// The status last emitted, for a store that mounts after the event fired.
#[tauri::command]
pub async fn sync_status(sync: State<'_, SyncController>) -> R<SyncStatusView> {
    Ok(sync.latest_status())
}

/// Whether the launch-time default-workspace gate (`App.vue`'s
/// `ensureDefault`) must still wait. A pure DB read — see
/// [`crate::sync::controller::SyncController::first_sync_pending`]'s doc —
/// so unlike [`sync_status`] it cannot race the controller's own spawned
/// `resume()` at launch: the frontend awaits this directly instead of the
/// SDK's in-memory status.
#[tauri::command]
pub async fn sync_first_sync_pending(
    db: State<'_, AppDb>,
    sync: State<'_, SyncController>,
) -> R<bool> {
    db.read(move |c| sync.first_sync_pending(c)).await
}

/// Everything the sync details' expert mode shows. Never a token.
#[tauri::command]
pub async fn sync_diagnostics(
    app: tauri::AppHandle,
    db: State<'_, AppDb>,
    sync: State<'_, SyncController>,
) -> R<SyncDiagnostics> {
    use tauri::Manager as _;
    let log_dir = app
        .path()
        .app_log_dir()
        .ok()
        .map(|dir| dir.display().to_string());
    db.read(move |c| sync.diagnostics(c, log_dir)).await
}

/// Refused changes, newest first. Dismissed ones only when asked for.
#[tauri::command]
pub async fn sync_rejections(db: State<'_, AppDb>, include_dismissed: bool) -> R<Vec<Rejection>> {
    db.read(move |c| rejections::list(c, include_dismissed))
        .await
}

/// Marks a rejection as seen.
#[tauri::command]
pub async fn sync_dismiss_rejection(db: State<'_, AppDb>, id: i64) -> R<()> {
    db.write(move |c| rejections::dismiss(c, id)).await
}

/// Puts a kept change's row back from its snapshot, queued for upload
/// (`rejections::restore`); `NOTHING_TO_RESTORE` or `PARENT_MISSING:<table>`
/// when it cannot.
#[tauri::command]
pub async fn sync_restore_rejection(db: State<'_, AppDb>, id: i64) -> R<()> {
    db.write(move |c| rejections::restore(c, id)).await
}

/// One row's change history from the server, newest first.
#[tauri::command]
pub async fn sync_history(
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
    table: String,
    row_id: String,
) -> R<Vec<ChangeRecord>> {
    let session = current_session(&auth).await?;
    sync.history(auth.tokens.clone(), &session, &table, &row_id)
        .await
}

/// Deletes all of the account's data on the server, from every device.
/// Returns the number of rows deleted.
#[tauri::command]
pub async fn sync_delete_account_data(
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
) -> R<u64> {
    let session = current_session(&auth).await?;
    sync.delete_account_data(auth.tokens.clone(), &session)
        .await
}

/// Deletes the whole account on the server: its data, its keys and its
/// sign-in. Returns the number of synced rows deleted.
#[tauri::command]
pub async fn sync_delete_account(
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
) -> R<u64> {
    let session = current_session(&auth).await?;
    sync.delete_account(auth.tokens.clone(), &session).await
}

/// The data server's MCP address, from its public metadata document. `None`
/// when nobody is signed in, or when the server runs without MCP.
#[tauri::command]
pub async fn sync_mcp_resource(
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
) -> R<Option<String>> {
    let store = auth.store.clone();
    let loaded = blocking(move || store.load())
        .await
        .map_err(|e| e.to_string())?;
    let Some(session) = loaded else {
        return Ok(None);
    };
    sync.mcp_resource(auth.tokens.clone(), &session).await
}

/// Why a [`sync_integrations`] request failed, sorted the way the
/// frontend's `ApiError` sorts its own (`src/sync/apiClient.ts`), so one
/// reading serves both the web app and the desktop.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct IntegrationsFailure {
    /// `retryable`, `unauthorized`, `upgrade-required` or `refused`.
    kind: &'static str,
    /// The API's status, for a refusal.
    status: Option<u16>,
    message: String,
}

impl From<ApiError> for IntegrationsFailure {
    fn from(err: ApiError) -> Self {
        let message = err.to_string();
        let (kind, status) = match err {
            ApiError::Retryable(_) => ("retryable", None),
            ApiError::Unauthorized => ("unauthorized", Some(401)),
            ApiError::UpgradeRequired => ("upgrade-required", Some(426)),
            ApiError::Refused(code, _) => ("refused", Some(code)),
        };
        Self {
            kind,
            status,
            message,
        }
    }
}

/// One request to the data server's `/integrations/*` with this device's
/// sign-in: the Linear and GitHub tokens the user keeps in their account.
/// Needs a sign-in, not sync. The answer's body as it came.
#[tauri::command]
pub async fn sync_integrations(
    auth: State<'_, AuthState>,
    sync: State<'_, SyncController>,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<String, IntegrationsFailure> {
    let session = current_session(&auth)
        .await
        .map_err(|_| IntegrationsFailure::from(ApiError::Unauthorized))?;
    sync.integrations(auth.tokens.clone(), &session, &method, &path, body)
        .await
        .map_err(IntegrationsFailure::from)
}

/// Clears `knorky.sync.pausedForProtocol`. Nothing calls this automatically:
/// it is for a "the sync server was updated, try again" affordance, and lets
/// the frontend's tests exercise the pause path.
#[tauri::command]
pub async fn sync_clear_pause(sync: State<'_, SyncController>) -> R<()> {
    sync.clear_pause();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::controller::DisableError;

    /// The frontend reads `kind` and `status` as its own `ApiError`'s.
    #[test]
    fn an_integrations_failure_is_sorted_as_the_frontend_sorts_it() {
        let wire = |err| serde_json::to_value(IntegrationsFailure::from(err)).unwrap();
        assert_eq!(wire(ApiError::Unauthorized)["kind"], "unauthorized");
        let refused = wire(ApiError::Refused(404, "no Linear key is stored".into()));
        assert_eq!(refused["kind"], "refused");
        assert_eq!(refused["status"], 404);
        assert!(refused["message"]
            .as_str()
            .unwrap()
            .contains("no Linear key is stored"));
        assert_eq!(
            wire(ApiError::Retryable("x".into()))["status"],
            serde_json::Value::Null
        );
    }

    /// The frontend's sync UI matches on this exact prefix —
    /// pinned at the boundary this file owns, even though the
    /// rendering itself lives in `DisableError`'s `Display` impl.
    #[test]
    fn a_pending_disable_or_reset_error_renders_with_the_frontends_prefix() {
        let err: R<()> = Err(DisableError::Pending(3)).map_err(|e: DisableError| e.to_string());
        assert_eq!(err.unwrap_err(), "PENDING:3");
    }

    #[test]
    fn a_failed_disable_or_reset_error_renders_as_its_own_message() {
        let err: R<()> = Err(DisableError::Failed("sync is not on".into()))
            .map_err(|e: DisableError| e.to_string());
        assert_eq!(err.unwrap_err(), "sync is not on");
    }

    #[test]
    fn first_run_choice_input_reads_the_three_wire_values_and_maps_them() {
        let connect: FirstRunChoiceInput = serde_json::from_str("\"connect\"").unwrap();
        let upload: FirstRunChoiceInput = serde_json::from_str("\"upload\"").unwrap();
        let discard: FirstRunChoiceInput = serde_json::from_str("\"discard\"").unwrap();

        assert!(matches!(
            FirstRunChoice::from(connect),
            FirstRunChoice::Connect
        ));
        assert!(matches!(
            FirstRunChoice::from(upload),
            FirstRunChoice::UploadLocal
        ));
        assert!(matches!(
            FirstRunChoice::from(discard),
            FirstRunChoice::DiscardLocal
        ));
    }

    #[test]
    fn an_unknown_choice_is_refused_rather_than_guessed() {
        assert!(serde_json::from_str::<FirstRunChoiceInput>("\"maybe\"").is_err());
    }
}
