//! Reading a REST request's arguments: query parameters for `GET`, a JSON
//! body for the rest, and path parameters merged into the same argument
//! structs the MCP tools take. Anything malformed is a `400` with what is
//! wrong, in the server's `{"error"}` shape.

use axum::extract::{FromRequest, FromRequestParts, Request};
use axum::http::request::Parts;
use serde::de::DeserializeOwned;
use serde_json::Value;

use super::error::RestError;

/// The query string as `T`.
pub struct Query<T>(pub T);

impl<T: DeserializeOwned, S: Send + Sync> FromRequestParts<S> for Query<T> {
    type Rejection = RestError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        axum::extract::Query::<T>::from_request_parts(parts, state)
            .await
            .map(|axum::extract::Query(value)| Query(value))
            .map_err(|rejection| RestError::BadRequest(rejection.body_text()))
    }
}

/// The body as a JSON object; an empty body, with or without a
/// `Content-Type`, is `{}`.
pub struct Body(pub Value);

impl<S: Send + Sync> FromRequest<S> for Body {
    type Rejection = RestError;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = axum::body::Bytes::from_request(request, state)
            .await
            .map_err(|rejection| RestError::BadRequest(rejection.body_text()))?;
        if bytes.iter().all(u8::is_ascii_whitespace) {
            return Ok(Body(Value::Object(Default::default())));
        }
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(value @ Value::Object(_)) => Ok(Body(value)),
            Ok(_) => Err(bad("the body must be a JSON object")),
            Err(err) => Err(bad(&format!("the body is not valid JSON: {err}"))),
        }
    }
}

fn bad(message: &str) -> RestError {
    RestError::BadRequest(message.to_string())
}

/// `body` read as `T`.
pub fn parse<T: DeserializeOwned>(body: Value) -> Result<T, RestError> {
    serde_json::from_value(body).map_err(|err| bad(&err.to_string()))
}

/// `body` with the path parameter `name` set to `value`, read as `T`. A body
/// that names the same field with another value is refused.
pub fn merged<T: DeserializeOwned>(name: &str, value: &str, body: Value) -> Result<T, RestError> {
    let Value::Object(mut fields) = body else {
        return Err(bad("the body must be a JSON object"));
    };
    match fields.get(name) {
        Some(Value::String(given)) if given == value => {}
        Some(_) => {
            return Err(bad(&format!(
                "{name} is given in the path; leave it out of the body"
            )))
        }
        None => {}
    }
    fields.insert(name.to_string(), Value::String(value.to_string()));
    parse(Value::Object(fields))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Debug, serde::Deserialize, PartialEq)]
    struct Args {
        entry_id: String,
        note: Option<String>,
    }

    #[test]
    fn a_path_parameter_joins_the_body() {
        let args: Args = merged("entry_id", "e1", json!({"note": "x"})).unwrap();
        assert_eq!(
            args,
            Args {
                entry_id: "e1".into(),
                note: Some("x".into())
            }
        );
    }

    #[test]
    fn the_same_value_in_the_body_is_fine_another_is_not() {
        assert!(merged::<Args>("entry_id", "e1", json!({"entry_id": "e1"})).is_ok());
        assert!(matches!(
            merged::<Args>("entry_id", "e1", json!({"entry_id": "e2"})),
            Err(RestError::BadRequest(_))
        ));
    }
}
