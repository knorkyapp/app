//! Logto's Management API, for the one thing this server asks of it: deleting
//! a user whose account is being deleted (`DELETE /account`).
//!
//! Each call gets a fresh token for the configured machine-to-machine app
//! (client credentials) and sends one request. Deleting an account is rare,
//! so the token is not kept.

use std::time::Duration;

use reqwest::{Client, StatusCode};
use serde::Deserialize;

/// The Management API's audience on a self-hosted Logto.
pub const DEFAULT_RESOURCE: &str = "https://default.logto.app/api";

/// How long one request to Logto may take.
const TIMEOUT: Duration = Duration::from_secs(10);

/// Where Logto is and which machine app may call its Management API.
#[derive(Clone, PartialEq, Eq)]
pub struct LogtoAdminConfig {
    /// Logto's address without a trailing slash, e.g. `http://logto:3001`.
    pub endpoint: String,
    pub client_id: String,
    pub client_secret: String,
    /// The Management API's audience; [`DEFAULT_RESOURCE`] unless set.
    pub resource: String,
}

/// The secret stays out of logs.
impl std::fmt::Debug for LogtoAdminConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LogtoAdminConfig")
            .field("endpoint", &self.endpoint)
            .field("client_id", &"<set>")
            .field("client_secret", &"<set>")
            .field("resource", &self.resource)
            .finish()
    }
}

/// Calls Logto's Management API.
pub struct LogtoAdmin {
    config: LogtoAdminConfig,
    http: Client,
}

#[derive(Deserialize)]
struct TokenAnswer {
    access_token: String,
}

impl LogtoAdmin {
    pub fn new(config: LogtoAdminConfig) -> Result<LogtoAdmin, String> {
        let http = Client::builder()
            .timeout(TIMEOUT)
            .build()
            .map_err(|err| format!("failed to build the Logto client: {err}"))?;
        Ok(LogtoAdmin { config, http })
    }

    /// Deletes the Logto user `sub`. A user Logto does not know counts as
    /// deleted, so a retry after a half-finished delete succeeds.
    pub async fn delete_user(&self, sub: &str) -> Result<(), String> {
        let token = self.token().await?;
        let mut url = reqwest::Url::parse(&format!("{}/api/users/", self.config.endpoint))
            .map_err(|err| format!("invalid Logto address: {err}"))?;
        // The id goes in as one path segment, escaped: never a path of its own.
        url.path_segments_mut()
            .map_err(|()| "invalid Logto address".to_string())?
            .pop_if_empty()
            .push(sub);
        let response = self
            .http
            .delete(url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|err| format!("Logto did not answer: {err}"))?;
        match response.status() {
            status if status.is_success() => Ok(()),
            StatusCode::NOT_FOUND => Ok(()),
            status => Err(format!("Logto refused to delete the user: {status}")),
        }
    }

    /// A Management API token for the machine app.
    async fn token(&self) -> Result<String, String> {
        // A form body, encoded by hand: this crate's reqwest has no `form`.
        let mut form = reqwest::Url::parse("http://form.invalid/").expect("a constant URL");
        form.query_pairs_mut()
            .append_pair("grant_type", "client_credentials")
            .append_pair("resource", &self.config.resource)
            .append_pair("scope", "all");
        let response = self
            .http
            .post(format!("{}/oidc/token", self.config.endpoint))
            .basic_auth(&self.config.client_id, Some(&self.config.client_secret))
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(form.query().unwrap_or_default().to_string())
            .send()
            .await
            .map_err(|err| format!("Logto did not answer: {err}"))?;
        let status = response.status();
        if !status.is_success() {
            return Err(format!("Logto refused the Management API token: {status}"));
        }
        response
            .json::<TokenAnswer>()
            .await
            .map(|answer| answer.access_token)
            .map_err(|err| format!("Logto's token answer was unreadable: {err}"))
    }
}
