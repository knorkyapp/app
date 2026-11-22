//! Who may call `/api/v1`: an API key, or a sign-in token for the sync API
//! (never one for MCP), on an account whose plan has the `api` feature.
//! Every refusal is a JSON `{"error"}`, never a 500, and the key never
//! reaches the log.

mod common;

use std::io::Write;
use std::sync::{Arc, Mutex, OnceLock};

use common::rest::RestHarness;
use common::{free, free_with_api, set_capabilities, unique_user_id};
use reqwest::{Method, StatusCode};
use sync_api::api_keys::{self, Lookup};

const PATH: &str = "/api/v1/clients";

/// Everything this binary's server logs, from the first test that asks.
fn captured_log() -> Arc<Mutex<Vec<u8>>> {
    static LOG: OnceLock<Arc<Mutex<Vec<u8>>>> = OnceLock::new();
    LOG.get_or_init(|| {
        let log = Arc::new(Mutex::new(Vec::new()));
        let sink = log.clone();
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(move || Sink(sink.clone()))
            .init();
        log
    })
    .clone()
}

struct Sink(Arc<Mutex<Vec<u8>>>);

impl Write for Sink {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

async fn assert_401(h: &RestHarness, authorization: Option<&str>, error: &str) {
    let answer = h.raw(authorization, Method::GET, PATH, None).await;
    assert_eq!(
        answer.status,
        StatusCode::UNAUTHORIZED,
        "{authorization:?}: {}",
        answer.json
    );
    assert_eq!(answer.json["error"], error, "{authorization:?}");
}

#[tokio::test]
async fn a_key_lists_the_clients() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let key = h.key(&user).await;

    let answer = h.get(&key, PATH).await;

    assert_eq!(answer.status, StatusCode::OK, "{}", answer.json);
    assert_eq!(answer.json, serde_json::json!([]));
}

#[tokio::test]
async fn no_key_is_401() {
    let h = RestHarness::start().await;
    assert_401(&h, None, "missing API key").await;
    assert_401(&h, Some("Bearer"), "missing API key").await;
    assert_401(&h, Some("Basic abc"), "missing API key").await;
}

#[tokio::test]
async fn a_wrong_or_revoked_key_is_401() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let wrong = api_keys::generate().unwrap();
    assert_401(&h, Some(&format!("Bearer {wrong}")), "invalid API key").await;

    let created = api_keys::create(h.pool(), &user, "gone", None, false)
        .await
        .unwrap();
    assert!(api_keys::revoke(h.pool(), &user, &created.row.id)
        .await
        .unwrap());
    assert_401(
        &h,
        Some(&format!("Bearer {}", created.key)),
        "invalid API key",
    )
    .await;
}

#[tokio::test]
async fn an_expired_key_is_401_with_its_sentence() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let created = api_keys::create(h.pool(), &user, "old", Some(30), false)
        .await
        .unwrap();
    sqlx::query("UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = $1")
        .bind(&created.row.id)
        .execute(h.pool())
        .await
        .unwrap();

    assert_401(
        &h,
        Some(&format!("Bearer {}", created.key)),
        "this API key has expired",
    )
    .await;
}

#[tokio::test]
async fn a_key_at_its_expiry_instant_is_expired() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let created = api_keys::create(h.pool(), &user, "edge", Some(30), false)
        .await
        .unwrap();
    let expires_at: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT expires_at FROM api_keys WHERE id = $1")
            .bind(&created.row.id)
            .fetch_one(h.pool())
            .await
            .unwrap();

    let at = api_keys::lookup(h.pool(), &created.key, expires_at)
        .await
        .unwrap();
    let before = api_keys::lookup(
        h.pool(),
        &created.key,
        expires_at - chrono::Duration::milliseconds(1),
    )
    .await
    .unwrap();

    assert_eq!(at, Lookup::Expired);
    assert!(matches!(before, Lookup::Valid { .. }), "{before:?}");
}

#[tokio::test]
async fn a_malformed_key_is_a_plain_401() {
    let h = RestHarness::start().await;
    let short = format!("Bearer kny_{}", "a".repeat(39));
    let dash = format!("Bearer kny_{}-", "a".repeat(39));
    for authorization in [
        "Bearer kny_abc",
        short.as_str(),
        dash.as_str(),
        "Bearer not-a-jwt",
    ] {
        assert_401(&h, Some(authorization), "invalid API key").await;
    }
}

#[tokio::test]
async fn lower_case_bearer_and_spaces_still_work() {
    let h = RestHarness::start().await;
    let key = h.key(&unique_user_id("rest-auth")).await;

    let answer = h
        .raw(Some(&format!("bearer   {key}  ")), Method::GET, PATH, None)
        .await;

    assert_eq!(answer.status, StatusCode::OK, "{}", answer.json);
}

#[tokio::test]
async fn a_sign_in_token_for_the_api_works_and_one_for_mcp_does_not() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");

    let app = h.get(&h.app_token(&user), PATH).await;
    assert_eq!(app.status, StatusCode::OK, "{}", app.json);

    assert_401(
        &h,
        Some(&format!("Bearer {}", h.mcp.token(&user))),
        "invalid API key",
    )
    .await;
}

#[tokio::test]
async fn a_free_account_gets_402() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let key = h.key(&user).await;
    set_capabilities(h.pool(), &user, free()).await;

    let answer = h.get(&key, PATH).await;

    assert_eq!(
        answer.status,
        StatusCode::PAYMENT_REQUIRED,
        "{}",
        answer.json
    );
    assert_eq!(answer.json["error"], "needs a paid plan");

    set_capabilities(h.pool(), &user, free_with_api()).await;
    assert_eq!(h.get(&key, PATH).await.status, StatusCode::OK);
}

#[tokio::test]
async fn a_key_cannot_manage_keys() {
    let h = RestHarness::start().await;
    let key = h.key(&unique_user_id("rest-auth")).await;

    let list = h.get(&key, "/account/api-keys").await;
    let create = h
        .send(
            &key,
            Method::POST,
            "/account/api-keys",
            Some(&serde_json::json!({"name": "spawn", "expires_in_days": null})),
        )
        .await;

    assert_eq!(list.status, StatusCode::UNAUTHORIZED);
    assert_eq!(create.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn last_used_is_written_once_a_minute() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let created = api_keys::create(h.pool(), &user, "used", None, false)
        .await
        .unwrap();
    let last_used = || async {
        sqlx::query_scalar::<_, Option<chrono::DateTime<chrono::Utc>>>(
            "SELECT last_used_at FROM api_keys WHERE id = $1",
        )
        .bind(&created.row.id)
        .fetch_one(h.pool())
        .await
        .unwrap()
    };
    assert_eq!(last_used().await, None);

    assert_eq!(h.get(&created.key, PATH).await.status, StatusCode::OK);
    let first = last_used().await.expect("written on first use");
    assert_eq!(h.get(&created.key, PATH).await.status, StatusCode::OK);

    assert_eq!(
        last_used().await,
        Some(first),
        "not again within the minute"
    );
}

#[tokio::test]
async fn too_many_bad_keys_are_429() {
    let h = RestHarness::start().await;
    let mut limited = false;
    for _ in 0..150 {
        let answer = h
            .raw(Some("Bearer kny_wrong"), Method::GET, PATH, None)
            .await;
        if answer.status == StatusCode::TOO_MANY_REQUESTS {
            limited = true;
            break;
        }
    }
    assert!(limited, "150 bad keys in a row hit the per-address limit");
}

#[tokio::test]
async fn the_key_never_reaches_the_log() {
    let log = captured_log();
    let h = RestHarness::start().await;
    let created = api_keys::create(h.pool(), &unique_user_id("rest-auth"), "quiet", None, false)
        .await
        .unwrap();

    assert_eq!(h.get(&created.key, PATH).await.status, StatusCode::OK);
    let wrong = api_keys::generate().unwrap();
    h.get(&wrong, PATH).await;

    let text = String::from_utf8_lossy(&log.lock().unwrap()).to_string();
    assert!(text.contains(PATH), "the capture sees the requests");
    for secret in [
        created.key.as_str(),
        &created.key[4..],
        wrong.as_str(),
        &wrong[4..],
    ] {
        assert!(!text.contains(secret), "a key reached the log");
    }
}

#[tokio::test]
async fn a_free_account_is_rate_limited_too() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let key = h.key(&user).await;
    set_capabilities(h.pool(), &user, free()).await;

    let mut limited = false;
    for _ in 0..100 {
        if h.get(&key, PATH).await.status == StatusCode::TOO_MANY_REQUESTS {
            limited = true;
            break;
        }
    }

    assert!(
        limited,
        "100 calls refused for the plan still hit the per-user limit"
    );
}

#[tokio::test]
async fn a_call_refused_for_the_plan_does_not_count_as_use() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let created = api_keys::create(h.pool(), &user, "lapsed", None, false)
        .await
        .unwrap();
    set_capabilities(h.pool(), &user, free()).await;

    assert_eq!(
        h.get(&created.key, PATH).await.status,
        StatusCode::PAYMENT_REQUIRED
    );

    let used: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT last_used_at FROM api_keys WHERE id = $1")
            .bind(&created.row.id)
            .fetch_one(h.pool())
            .await
            .unwrap();
    assert_eq!(used, None);
}

#[tokio::test]
async fn a_read_only_key_reads_but_every_write_is_403() {
    let h = RestHarness::start().await;
    let user = unique_user_id("rest-auth");
    let c = common::mcp::seed_catalog(&h.mcp, &user).await;
    let created = api_keys::create(h.pool(), &user, "dashboard", None, true)
        .await
        .unwrap();
    assert!(created.row.read_only);
    let key = created.key;

    let read = h.get(&key, PATH).await;
    assert_eq!(read.status, StatusCode::OK, "{}", read.json);
    let task = format!("/api/v1/tasks/{}", c.open);
    for (method, path, body) in [
        (
            Method::POST,
            "/api/v1/tasks".to_string(),
            Some(serde_json::json!({"project_id": c.website, "title": "Nope"})),
        ),
        (
            Method::PATCH,
            task.clone(),
            Some(serde_json::json!({"title": "Nope"})),
        ),
        (Method::DELETE, task.clone(), None),
        (
            Method::POST,
            "/api/v1/timers".to_string(),
            Some(serde_json::json!({"task_id": c.open})),
        ),
    ] {
        let answer = h.send(&key, method.clone(), &path, body.as_ref()).await;
        assert_eq!(answer.status, StatusCode::FORBIDDEN, "{method} {path}");
        assert_eq!(
            answer.json["error"],
            "this API key is read-only; use a key that may change data"
        );
    }
    let row = h.mcp.inner.row("tasks", &c.open).await.unwrap();
    assert_eq!(row["title"], "Write invoice", "nothing changed");
    let tasks: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE user_id = $1")
        .bind(&user)
        .fetch_one(h.pool())
        .await
        .unwrap();
    let full = h.key(&user).await;
    let made = h
        .send(
            &full,
            Method::POST,
            "/api/v1/tasks",
            Some(&serde_json::json!({"project_id": c.website, "title": "Yes"})),
        )
        .await;
    assert_eq!(made.status, StatusCode::OK, "a full key still writes");
    let after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE user_id = $1")
        .bind(&user)
        .fetch_one(h.pool())
        .await
        .unwrap();
    assert_eq!(after, tasks + 1);
}
