//! `GET /account` -- the signed-in user's capabilities and the two account
//! links, so the app can show limits and where to change them. A link that is
//! not configured is left out of the answer. `canDeleteAccount` says whether
//! `DELETE /account` is there.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::json;

use crate::auth::AuthUser;
use crate::capabilities::{store, Capabilities};
use crate::AppState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountAnswer {
    capabilities: Capabilities,
    #[serde(skip_serializing_if = "Option::is_none")]
    upgrade_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manage_url: Option<String>,
    /// Whether `DELETE /account` is there: the server can delete the sign-in.
    can_delete_account: bool,
}

pub async fn account(State(state): State<AppState>, AuthUser(sub): AuthUser) -> Response {
    match load(&state, &sub).await {
        Ok(capabilities) => Json(AccountAnswer {
            capabilities,
            upgrade_url: state.account_upgrade_url.clone(),
            manage_url: state.account_manage_url.clone(),
            can_delete_account: state.logto_admin.is_some(),
        })
        .into_response(),
        Err(error) => {
            tracing::error!(user = %sub, %error, "account: loading capabilities failed");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "failed to load the account" })),
            )
                .into_response()
        }
    }
}

async fn load(state: &AppState, user_id: &str) -> Result<Capabilities, sqlx::Error> {
    let mut conn = state.pool.acquire().await?;
    store::load(&mut conn, user_id, &state.default_capabilities).await
}
