//! How `/api/v1` refuses: a status and `{"error": "<sentence>"}`, the shape
//! every route of the server uses. Database errors are logged here and
//! shown as a generic sentence.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use crate::ops::error::OpError;

#[derive(Debug)]
pub enum RestError {
    /// What the operation said.
    Op(OpError),
    /// The request's arguments are malformed, with what is wrong.
    BadRequest(String),
}

impl From<OpError> for RestError {
    fn from(err: OpError) -> Self {
        RestError::Op(err)
    }
}

/// `{"error": message}` with `status`.
pub fn refusal(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

impl IntoResponse for RestError {
    fn into_response(self) -> Response {
        match self {
            RestError::BadRequest(message) => refusal(StatusCode::BAD_REQUEST, &message),
            RestError::Op(err) => {
                let status = match &err {
                    OpError::NotFound(_) => StatusCode::NOT_FOUND,
                    OpError::Refused(_) => StatusCode::UNPROCESSABLE_ENTITY,
                    OpError::PaidPlan(_) => StatusCode::PAYMENT_REQUIRED,
                    OpError::Database(cause) => {
                        tracing::error!(error = %cause, "rest: an operation's database work failed");
                        StatusCode::INTERNAL_SERVER_ERROR
                    }
                };
                refusal(status, &err.sentence())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_error_has_its_status() {
        let status = |err: RestError| err.into_response().status();
        assert_eq!(
            status(OpError::NotFound("task").into()),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            status(OpError::Refused("no".into()).into()),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        assert_eq!(
            status(OpError::PaidPlan("needs a paid plan".into()).into()),
            StatusCode::PAYMENT_REQUIRED
        );
        assert_eq!(
            status(OpError::Database(sqlx::Error::PoolTimedOut).into()),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            status(RestError::BadRequest("x".into())),
            StatusCode::BAD_REQUEST
        );
    }
}
