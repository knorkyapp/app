//! Linear with the stored key: `POST /integrations/linear/graphql`
//! `{"query", "variables"}` forwards one GraphQL request and answers
//! `{"status", "rateLimitReset", "body"}`. Queries only (`graphql_guard`).

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::{error, stored_key, unavailable, unreachable, Provider, Verdict};
use crate::auth::AuthUser;
use crate::routes::graphql_guard::is_read_only;
use crate::AppState;

/// The header Linear names the end of the rate-limit window in.
const RATE_LIMIT_RESET: &str = "x-ratelimit-requests-reset";

#[derive(Deserialize)]
pub struct GraphqlBody {
    query: String,
    #[serde(default)]
    variables: Option<Value>,
}

/// Asks Linear whose `key` this is.
pub(crate) async fn verify(state: &AppState, key: &str) -> Result<Verdict, Box<Response>> {
    let answer = forward(state, key, &json!({ "query": "{ viewer { id name } }" })).await?;
    if answer.status == 401 || answer.status == 403 {
        return Ok(Verdict::Rejected);
    }
    match answer
        .body
        .pointer("/data/viewer/name")
        .and_then(Value::as_str)
    {
        Some(name) => Ok(Verdict::Accepted(name.to_string())),
        None => {
            let message = answer
                .body
                .pointer("/errors/0/message")
                .and_then(Value::as_str)
                .unwrap_or("unexpected answer from Linear");
            Err(Box::new(error(StatusCode::BAD_GATEWAY, message)))
        }
    }
}

pub async fn graphql(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Json(body): Json<GraphqlBody>,
) -> Response {
    let Some(sealer) = state.sealer.as_deref() else {
        return unavailable();
    };
    if !is_read_only(&body.query) {
        tracing::warn!(user = %sub, "refused a Linear request that is not a query");
        return error(
            StatusCode::FORBIDDEN,
            "only queries are forwarded to Linear",
        );
    }
    let Some(_slot) = state.integration_slots.take(&sub) else {
        return error(
            StatusCode::TOO_MANY_REQUESTS,
            "too many Linear requests at once",
        );
    };
    let key = match stored_key(&state, sealer, &sub, Provider::Linear).await {
        Ok(key) => key,
        Err(response) => return *response,
    };
    let request = json!({ "query": body.query, "variables": body.variables });
    match forward(&state, &key, &request).await {
        Ok(answer) => Json(json!({
            "status": answer.status,
            "rateLimitReset": answer.rate_limit_reset,
            "body": answer.body,
        }))
        .into_response(),
        Err(response) => *response,
    }
}

struct LinearAnswer {
    status: u16,
    rate_limit_reset: Option<String>,
    body: Value,
}

/// One request to Linear with `key`. Linear's own failures come back as an
/// answer; only not reaching Linear at all is an error.
async fn forward(
    state: &AppState,
    key: &str,
    request: &Value,
) -> Result<LinearAnswer, Box<Response>> {
    let response = state
        .http
        .post(&state.linear_api_url)
        // no "Bearer": Linear refuses a prefixed personal API key
        .header("Authorization", key)
        .json(request)
        .send()
        .await
        .map_err(|err| unreachable(Provider::Linear, err))?;
    let status = response.status().as_u16();
    let rate_limit_reset = response
        .headers()
        .get(RATE_LIMIT_RESET)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    // an answer that is not JSON (a proxy's error page) is passed on as null
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    Ok(LinearAnswer {
        status,
        rate_limit_reset,
        body,
    })
}
