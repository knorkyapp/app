//! `POST /sync/upload` — the protocol check, the batch limit, and one
//! transaction per request with every op applied in its own savepoint (see
//! `apply`), after answering re-sent ops from the change log. All SQL lives
//! in `apply` and `changelog`.
//!
//! Answers `200 {"results":[…]}` with one result per op, in op order; `401`
//! without a valid token; `426` for a protocol outside [`MIN_PROTOCOL`] to
//! [`PROTOCOL_VERSION`]; `400` without the protocol, device or client header
//! or with a body that is not a batch; `413` above [`MAX_OPS`] ops; `500`
//! when the database fails in a way that is not the ops' fault, so the
//! client retries the whole batch.

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::apply::{apply_op, OpContext, OpResult, UploadOp};
use crate::auth::AuthUser;
use crate::capabilities::{enforce, store, Capabilities};
use crate::changelog;
use crate::AppState;

/// The newest upload protocol this service speaks. A client sending a newer
/// one gets `426` and pauses sync until the server is updated.
pub const PROTOCOL_VERSION: &str = "20";

/// The oldest upload protocol this service still takes. Raise it only for a
/// change an older app cannot live with, such as a renamed or dropped
/// column: those apps then get `426` and pause sync until they are updated.
/// A version that only adds columns needs no raise, since an older app
/// neither sends nor can clear them (it uploads only the columns it changed).
///
/// Protocol 11: an issue may be linked to several tasks. Builds before it
/// hold a unique index on the issue's links and cannot apply such links, so
/// their download would fail on every sync; they are told to update instead.
///
/// Protocol 12: the account's plan. Builds before it do not know a plan
/// refusal (`402`): they would show it as an unexplained lost change and
/// offer no way to upgrade. They are told to update before limits apply.
///
/// Protocol 13: a task field can belong to a client or a project. Builds
/// before it read every field as the whole workspace's and would show a
/// project's field on every task; they are told to update instead.
///
/// Protocol 14 only added a task's `due_date`, protocol 15 only the
/// `dashboard_widgets` table, protocol 16 only a task's `starred` and
/// `my_day`, protocol 17 only a task's `number` (which the server sets,
/// never the app), protocol 18 only the `notes` table (an older app
/// parks its rows in `ps_untyped`) and a task's `note_id` (parked in
/// `_extra`), protocol 19 only a note's `pinned` and `color`, and protocol 20
/// only `working_until` on `agent_work`, which the server alone sets (both
/// parked in `_extra` too), so none needs a raise.
pub const MIN_PROTOCOL: u32 = 13;

/// [`PROTOCOL_VERSION`] as a number.
pub fn newest_protocol() -> u32 {
    PROTOCOL_VERSION
        .parse()
        .expect("PROTOCOL_VERSION is a whole number")
}

/// Whether this service takes an upload in protocol `value`.
#[derive(Debug, PartialEq, Eq)]
pub enum Protocol {
    Taken,
    /// Older than [`MIN_PROTOCOL`], or not a version at all: the app needs
    /// an update.
    TooOld,
    /// Newer than [`PROTOCOL_VERSION`]: the server needs an update.
    TooNew,
}

pub fn check_protocol(value: &str) -> Protocol {
    match value.parse::<u32>() {
        Ok(v) if v > newest_protocol() => Protocol::TooNew,
        Ok(v) if v >= MIN_PROTOCOL => Protocol::Taken,
        _ => Protocol::TooOld,
    }
}

/// The protocols this service takes, for the `426` answer and
/// `GET /sync/status`, so an app can tell whether it may sync.
pub fn protocol_range() -> Value {
    json!({ "minProtocol": MIN_PROTOCOL, "protocol": newest_protocol() })
}

/// The most ops one request may carry.
pub const MAX_OPS: usize = 500;

const PROTOCOL_HEADER: &str = "x-sync-protocol";
const DEVICE_HEADER: &str = "x-sync-device";
const CLIENT_HEADER: &str = "x-sync-client";

#[derive(Deserialize)]
struct Batch {
    ops: Vec<Value>,
}

pub async fn upload(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(protocol) = header(&headers, PROTOCOL_HEADER) else {
        return error(StatusCode::BAD_REQUEST, "missing X-Sync-Protocol header");
    };
    match check_protocol(protocol) {
        Protocol::Taken => {}
        Protocol::TooOld => {
            return upgrade_required("unsupported sync protocol; update the app");
        }
        Protocol::TooNew => {
            return upgrade_required("the sync server is older than the app; update the server");
        }
    }
    let (Some(device_id), Some(client_id)) = (
        header(&headers, DEVICE_HEADER),
        header(&headers, CLIENT_HEADER),
    ) else {
        return error(
            StatusCode::BAD_REQUEST,
            "missing X-Sync-Device or X-Sync-Client header",
        );
    };
    let Ok(batch) = serde_json::from_slice::<Batch>(&body) else {
        return error(StatusCode::BAD_REQUEST, "the body must be {\"ops\": [...]}");
    };
    if batch.ops.len() > MAX_OPS {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "at most 500 ops per request");
    }

    let capabilities = match load_capabilities(&state, &sub).await {
        Ok(capabilities) => capabilities,
        Err(err) => return batch_failed(&sub, &err),
    };
    let ctx = OpContext {
        user_id: &sub,
        device_id,
        client_id,
        columns: &state.columns,
        capabilities: &capabilities,
    };
    match apply_batch(&state.pool, &ctx, &batch.ops).await {
        Ok(results) => Json(json!({ "results": results })).into_response(),
        Err(err) => batch_failed(&sub, &err),
    }
}

/// The user's capabilities, read once per request on a connection of its
/// own, before the batch's transaction begins.
async fn load_capabilities(state: &AppState, user_id: &str) -> Result<Capabilities, sqlx::Error> {
    let mut conn = state.pool.acquire().await?;
    store::load(&mut conn, user_id, &state.default_capabilities).await
}

fn batch_failed(user_id: &str, err: &sqlx::Error) -> Response {
    tracing::error!(user = %user_id, error = %err, "upload: the batch failed; the client will retry it");
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "the upload failed; retry it",
    )
}

/// Every op in one transaction, each in its own savepoint. An op that does
/// not even parse is rejected alone, like any other invalid op; an op this
/// client already had applied is answered from the change log without
/// being written again, so a re-sent batch cannot undo a later change.
async fn apply_batch(
    pool: &PgPool,
    ctx: &OpContext<'_>,
    ops: &[Value],
) -> Result<Vec<OpResult>, sqlx::Error> {
    let parsed: Vec<Result<UploadOp, String>> = ops
        .iter()
        .map(|raw| UploadOp::deserialize(raw).map_err(|err| format!("malformed operation: {err}")))
        .collect();
    let op_ids: Vec<i64> = parsed.iter().flatten().map(|op| op.op_id).collect();

    let mut tx = pool.begin().await?;
    if parsed.iter().flatten().any(|op| op.table == "notes") {
        enforce::take_lock(&mut tx, ctx.user_id).await?;
    } else {
        enforce::lock_account(&mut tx, ctx.user_id, ctx.capabilities).await?;
    }
    let logged = changelog::already_logged(&mut tx, ctx, &op_ids).await?;
    let mut results = Vec::with_capacity(ops.len());
    for op in &parsed {
        let result = match op {
            Ok(op) => match logged.replay(op) {
                Some(replayed) => replayed,
                None => apply_op(&mut tx, ctx, op).await?,
            },
            Err(reason) => OpResult::Rejected {
                code: 400,
                reason: reason.clone(),
            },
        };
        results.push(result);
    }
    tx.commit().await?;
    Ok(results)
}

/// A header's value, if present, visible ASCII and not empty.
fn header<'h>(headers: &'h HeaderMap, name: &str) -> Option<&'h str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn error(status: StatusCode, message: &'static str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn upgrade_required(message: &'static str) -> Response {
    let mut body = protocol_range();
    body["error"] = json!(message);
    (StatusCode::UPGRADE_REQUIRED, Json(body)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_oldest_protocol_taken_is_never_newer_than_the_newest() {
        assert!(MIN_PROTOCOL <= newest_protocol());
    }

    #[test]
    fn every_version_from_the_oldest_to_the_newest_is_taken() {
        for v in MIN_PROTOCOL..=newest_protocol() {
            assert_eq!(check_protocol(&v.to_string()), Protocol::Taken, "{v}");
        }
        assert_eq!(
            check_protocol(&(MIN_PROTOCOL - 1).to_string()),
            Protocol::TooOld
        );
        assert_eq!(
            check_protocol(&(newest_protocol() + 1).to_string()),
            Protocol::TooNew
        );
        assert_eq!(check_protocol("five"), Protocol::TooOld);
    }
}
