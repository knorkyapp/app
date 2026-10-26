//! `CapabilityWriter` -- an axum extractor that lets only the configured
//! machine-to-machine client, holding the right scope, through.
//!
//! A missing or invalid token answers like [`AuthUser`](super::AuthUser)
//! does (`401`, or `503` when the issuer is out). A valid token that is not
//! the configured client's, or lacks the scope, answers `403`.

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use super::bearer_token;
use super::oidc::AuthError;
use crate::AppState;

/// The scope a machine token needs to set an account's capabilities.
pub const CAPABILITIES_SCOPE: &str = "capabilities:write";

/// Proof that the caller is the configured machine client with
/// [`CAPABILITIES_SCOPE`].
pub struct CapabilityWriter;

/// Why a request was not let through.
pub enum MachineRejection {
    /// The token is missing, invalid, or could not be checked.
    Auth(AuthError),
    /// A valid token, but not the configured client's or without the scope.
    Forbidden,
}

impl FromRequestParts<AppState> for CapabilityWriter {
    type Rejection = MachineRejection;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = bearer_token(&parts.headers).ok_or(AuthError::Missing)?;
        let verified = state.verifier.verify_token(token).await?;

        let is_client = state.capabilities_client_id.as_deref() == Some(verified.sub.as_str());
        let has_scope = verified.scopes.iter().any(|s| s == CAPABILITIES_SCOPE);
        if is_client && has_scope {
            Ok(CapabilityWriter)
        } else {
            tracing::warn!(
                sub = %verified.sub,
                is_client,
                has_scope,
                "refusing to set capabilities: the token is not the capabilities client's"
            );
            Err(MachineRejection::Forbidden)
        }
    }
}

impl From<AuthError> for MachineRejection {
    fn from(error: AuthError) -> Self {
        MachineRejection::Auth(error)
    }
}

impl IntoResponse for MachineRejection {
    fn into_response(self) -> Response {
        match self {
            MachineRejection::Auth(error) => error.into_response(),
            MachineRejection::Forbidden => (
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "not allowed" })),
            )
                .into_response(),
        }
    }
}
