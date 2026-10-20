//! GitHub with the stored token: `POST /integrations/github/rest` `{"path"}`
//! sends one `GET` to GitHub's REST API and answers `{"status", "headers",
//! "body"}`, `headers` holding only the rate-limit ones the app reads.
//!
//! `GET` only, and only the paths the app asks for (`is_allowed_path`): what
//! a stolen session could otherwise do is act in GitHub as the user.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::{error, stored_key, unavailable, unreachable, Provider, Verdict};
use crate::auth::AuthUser;
use crate::AppState;

/// The answer headers passed back: what tells a rate limit from a refusal,
/// and when it lifts.
const PASSED_HEADERS: [&str; 3] = ["retry-after", "x-ratelimit-reset", "x-ratelimit-remaining"];
/// Longer than any path the app builds; a search query is the long one.
const MAX_PATH_LEN: usize = 2048;

#[derive(Deserialize)]
pub struct RestBody {
    path: String,
}

/// Asks GitHub whose `token` this is.
pub(crate) async fn verify(state: &AppState, token: &str) -> Result<Verdict, Box<Response>> {
    let answer = get(state, token, "/user").await?;
    if answer.status == 401 || answer.status == 403 {
        return Ok(Verdict::Rejected);
    }
    match answer.body.get("login").and_then(Value::as_str) {
        Some(login) if (200..300).contains(&answer.status) => {
            Ok(Verdict::Accepted(login.to_string()))
        }
        _ => Err(Box::new(error(
            StatusCode::BAD_GATEWAY,
            &format!("GitHub answered {}", answer.status),
        ))),
    }
}

pub async fn rest(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Json(body): Json<RestBody>,
) -> Response {
    let Some(sealer) = state.sealer.as_deref() else {
        return unavailable();
    };
    if !is_allowed_path(&body.path) {
        tracing::warn!(user = %sub, "refused a GitHub request outside the allowed paths");
        return error(
            StatusCode::FORBIDDEN,
            "only reading issues and repositories is forwarded to GitHub",
        );
    }
    let Some(_slot) = state.integration_slots.take(&sub) else {
        return error(
            StatusCode::TOO_MANY_REQUESTS,
            "too many GitHub requests at once",
        );
    };
    let token = match stored_key(&state, sealer, &sub, Provider::Github).await {
        Ok(token) => token,
        Err(response) => return *response,
    };
    match get(&state, &token, &body.path).await {
        Ok(answer) => Json(json!({
            "status": answer.status,
            "headers": answer.headers,
            "body": answer.body,
        }))
        .into_response(),
        Err(response) => *response,
    }
}

/// The paths the app reads: who the token belongs to, the repositories it
/// reaches, one repository, one issue, the first page of an issue's timeline
/// (the pull requests that mention it), and the issue search. Each segment is
/// what GitHub allows in a name, so nothing climbs out of these with `..`.
/// A repository renamed or moved answers its old name with a redirect to the
/// same paths by its id (`/repositories/{id}/…`), which the app follows.
fn is_allowed_path(path: &str) -> bool {
    if path.len() > MAX_PATH_LEN || !path.chars().all(|c| c.is_ascii_graphic()) {
        return false;
    }
    let (route, query) = path.split_once('?').unwrap_or((path, ""));
    if query.contains('#') {
        return false;
    }
    let segments: Vec<&str> = route.strip_prefix('/').unwrap_or("").split('/').collect();
    match segments.as_slice() {
        ["user"] => query.is_empty(),
        ["user", "repos"] | ["search", "issues"] => true,
        ["repos", owner, repo] => query.is_empty() && is_name(owner) && is_name(repo),
        ["repos", owner, repo, "issues", number] => {
            query.is_empty() && is_issue(owner, repo, number)
        }
        ["repos", owner, repo, "issues", number, "timeline"] => {
            query == "per_page=100" && is_issue(owner, repo, number)
        }
        ["repositories", id] => query.is_empty() && is_number(id),
        ["repositories", id, "issues", number] => {
            query.is_empty() && is_number(id) && is_number(number)
        }
        ["repositories", id, "issues", number, "timeline"] => {
            query == "per_page=100" && is_number(id) && is_number(number)
        }
        _ => false,
    }
}

/// One issue of one repository, by its number.
fn is_issue(owner: &str, repo: &str, number: &str) -> bool {
    is_name(owner) && is_name(repo) && is_number(number)
}

/// An issue number or a repository id.
fn is_number(segment: &str) -> bool {
    !segment.is_empty() && segment.chars().all(|c| c.is_ascii_digit())
}

/// An owner or repository name: letters, digits, dot, dash, underscore, and
/// never only dots.
fn is_name(segment: &str) -> bool {
    !segment.is_empty()
        && segment
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        && !segment.chars().all(|c| c == '.')
}

struct GithubAnswer {
    status: u16,
    headers: Map<String, Value>,
    body: Value,
}

/// One `GET` to GitHub with `token`. GitHub's own failures come back as an
/// answer; only not reaching GitHub at all is an error.
async fn get(state: &AppState, token: &str, path: &str) -> Result<GithubAnswer, Box<Response>> {
    let response = state
        .http
        .get(format!("{}{path}", state.github_api_url))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        // the version the app reads its payloads in
        .header("X-GitHub-Api-Version", "2022-11-28")
        // GitHub refuses a request without one
        .header("User-Agent", "integrations-proxy")
        .send()
        .await
        .map_err(|err| unreachable(Provider::Github, err))?;
    let status = response.status().as_u16();
    let headers = PASSED_HEADERS
        .iter()
        .filter_map(|name| {
            let value = response.headers().get(*name)?.to_str().ok()?;
            Some((name.to_string(), Value::String(value.to_string())))
        })
        .collect();
    // an answer that is not JSON (a proxy's error page) is passed on as null
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    Ok(GithubAnswer {
        status,
        headers,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::is_allowed_path;

    #[test]
    fn the_paths_the_app_reads_are_allowed() {
        for path in [
            "/user",
            "/user/repos?per_page=100&page=1&sort=updated&direction=desc",
            "/repos/octo-org/hello.world",
            "/repos/octo_org/repo/issues/42",
            "/repos/octo_org/repo/issues/42/timeline?per_page=100",
            "/search/issues?q=repo%3Aa%2Fb+is%3Aopen&per_page=25",
            // where a renamed repository's old name redirects to
            "/repositories/1397526892",
            "/repositories/1397526892/issues/42",
            "/repositories/1397526892/issues/42/timeline?per_page=100",
        ] {
            assert!(is_allowed_path(path), "{path}");
        }
    }

    #[test]
    fn anything_else_is_not() {
        for path in [
            "",
            "/",
            "user",
            "/user/emails",
            "/user?x=1",
            "/repos/a/b/issues/1/comments",
            "/repos/a/b/issues/1/timeline",
            "/repos/a/b/issues/1/timeline?per_page=100&page=2",
            "/repos/a/b/issues/x/timeline?per_page=100",
            "/repos/a/b/issues/x",
            "/repos/../b",
            "/repos/a/..",
            "/repos/a/b/pulls/1",
            "//evil.example/user",
            "/repos/a/b?x=1",
            "/user/repos?a=1#frag",
            "/search/issues?q=a b",
            "/search/issues?q=a\nb",
            "/orgs/a/repos",
            "/repositories",
            "/repositories/x",
            "/repositories/1?x=1",
            "/repositories/1/issues/x",
            "/repositories/1/issues/1/comments",
            "/repositories/1/issues/1/timeline",
            "/repositories/../issues/1",
        ] {
            assert!(!is_allowed_path(path), "{path}");
        }
    }
}
