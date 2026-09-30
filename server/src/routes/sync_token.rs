//! `GET /sync/token` -- mints a five-minute PowerSync token for the caller.
//! `GET /.well-known/jwks.json` -- publishes the public key that token is
//! signed with, unauthenticated: this is what PowerSync's `service.yaml`
//! (`client_auth.jwks_uri`) fetches to verify it.

use axum::extract::State;
use axum::response::IntoResponse;
use axum::Json;
use serde_json::json;

use crate::auth::AuthUser;
use crate::token::TOKEN_TTL_SECS;
use crate::AppState;

pub async fn token(State(state): State<AppState>, AuthUser(sub): AuthUser) -> impl IntoResponse {
    let now = jsonwebtoken::get_current_timestamp();
    let token = state.signing_key.mint(&sub, &state.powersync_audience, now);

    Json(json!({
        "token": token,
        "endpoint": state.powersync_public_url,
        "expiresAt": now + TOKEN_TTL_SECS,
    }))
}

pub async fn jwks(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.signing_key.jwks())
}
