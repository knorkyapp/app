//! The REST reads: each takes its arguments as query parameters and answers
//! what the MCP tool of the same name answers.

use axum::extract::{Query, State};
use axum::{Extension, Json};
use serde_json::Value;

use super::auth::RestUser;
use super::error::RestError;
use crate::ops::args::ListClients;
use crate::ops::lists;
use crate::AppState;

type Answer = Result<Json<Value>, RestError>;

pub async fn clients(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<ListClients>,
) -> Answer {
    Ok(Json(lists::clients(&state.pool, &user, args).await?))
}
