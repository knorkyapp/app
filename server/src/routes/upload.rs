//! `POST /sync/upload` — the protocol check, the batch limit, and one
//! transaction per request with every op applied in its own savepoint (see
//! `apply`), after answering re-sent ops from the change log. All SQL lives
//! in `apply` and `changelog`.
//!
//! Answers `200 {"results":[…]}` with one result per op, in op order; `401`
//! without a valid token; `426` for a protocol other than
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

/// The upload protocol this service speaks. A client sending another
/// version gets `426` and pauses sync until the app is updated.
pub const PROTOCOL_VERSION: &str = "4";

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
    match header(&headers, PROTOCOL_HEADER) {
        None => return error(StatusCode::BAD_REQUEST, "missing X-Sync-Protocol header"),
        Some(PROTOCOL_VERSION) => {}
        Some(_) => {
            return error(
                StatusCode::UPGRADE_REQUIRED,
                "unsupported sync protocol; update the app",
            )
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
    enforce::lock_account(&mut tx, ctx.user_id, ctx.capabilities).await?;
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
