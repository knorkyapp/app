//! `/account/api-keys`: a signed-in user makes, lists and revokes the keys
//! scripts call `/api/v1` with. A key is shown once and stored only as its
//! SHA-256; at most 25 per account; making one needs the `api` feature.

mod common;

use common::upload::Harness;
use common::{free, set_capabilities, unique_user_id, AUDIENCE};
use reqwest::StatusCode;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sync_api::routes::account_data::CONFIRM;

struct Keys {
    h: Harness,
    user: String,
    token: String,
}

impl Keys {
    async fn start(label: &str) -> Keys {
        let h = Harness::start().await;
        let user = unique_user_id(label);
        let token = h.mock.token(&user, AUDIENCE, 3600);
        Keys { h, user, token }
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.h.addr)
    }

    async fn list(&self) -> (StatusCode, Value) {
        let response = self
            .h
            .client
            .get(self.url("/account/api-keys"))
            .bearer_auth(&self.token)
            .send()
            .await
            .unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    async fn create(&self, body: Value) -> (StatusCode, Value) {
        let response = self
            .h
            .client
            .post(self.url("/account/api-keys"))
            .bearer_auth(&self.token)
            .json(&body)
            .send()
            .await
            .unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    async fn create_ok(&self, name: &str) -> Value {
        let (status, body) = self
            .create(json!({"name": name, "expires_in_days": 90}))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn revoke_as(&self, token: &str, id: &str) -> StatusCode {
        self.h
            .client
            .delete(self.url(&format!("/account/api-keys/{id}")))
            .bearer_auth(token)
            .send()
            .await
            .unwrap()
            .status()
    }

    async fn revoke(&self, id: &str) -> StatusCode {
        self.revoke_as(&self.token, id).await
    }

    async fn rows(&self) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM api_keys WHERE user_id = $1")
            .bind(&self.user)
            .fetch_one(&self.h.pool)
            .await
            .unwrap()
    }
}

/// Whole days from now until `stamp`, rounded to the nearest day.
fn days_from_now(stamp: &Value) -> i64 {
    let at = chrono::DateTime::parse_from_rfc3339(stamp.as_str().expect("a timestamp")).unwrap();
    let hours = (at.with_timezone(&chrono::Utc) - chrono::Utc::now()).num_hours();
    (hours + 12).div_euclid(24)
}

#[tokio::test]
async fn without_a_sign_in_it_is_401() {
    let k = Keys::start("keys").await;
    let response =
        k.h.client
            .get(k.url("/account/api-keys"))
            .send()
            .await
            .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn the_key_is_shown_once_and_stored_hashed() {
    let k = Keys::start("keys").await;

    let created = k.create_ok("Zapier").await;

    let key = created["key"].as_str().expect("the key").to_string();
    assert!(key.starts_with("kny_") && key.len() == 44, "{key}");
    assert_eq!(created["name"], "Zapier");
    assert_eq!(created["prefix"], key[4..12]);
    assert_eq!(created["expired"], false);
    assert!(created["last_used_at"].is_null());
    let stored: Vec<u8> = sqlx::query_scalar("SELECT key_hash FROM api_keys WHERE id = $1")
        .bind(created["id"].as_str().unwrap())
        .fetch_one(&k.h.pool)
        .await
        .unwrap();
    assert_eq!(stored, Sha256::digest(key.as_bytes()).to_vec());
}

#[tokio::test]
async fn a_created_key_is_listed_without_its_secret() {
    let k = Keys::start("keys").await;
    let created = k.create_ok("Script").await;
    let key = created["key"].as_str().unwrap();

    let (status, body) = k.list().await;

    assert_eq!(status, StatusCode::OK);
    let keys = body["keys"].as_array().expect("a list");
    assert_eq!(keys.len(), 1, "{body}");
    assert_eq!(keys[0]["id"], created["id"]);
    assert_eq!(keys[0]["name"], "Script");
    assert!(keys[0].get("key").is_none(), "{body}");
    assert!(keys[0].get("key_hash").is_none(), "{body}");
    assert!(!body.to_string().contains(key), "the key is never listed");
    assert_eq!(body["api_url"], format!("{AUDIENCE}/api/v1"));
}

#[tokio::test]
async fn expiry_choices_are_30_90_365_or_never() {
    let k = Keys::start("keys").await;
    for days in [30, 90, 365] {
        let (status, body) = k
            .create(json!({"name": "k", "expires_in_days": days}))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(days_from_now(&body["expires_at"]), days, "{body}");
    }
    let (status, body) = k
        .create(json!({"name": "k", "expires_in_days": null}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["expires_at"].is_null(), "{body}");
    for bad in [json!(7), json!(0), json!(-30), json!("90")] {
        let (status, body) = k.create(json!({"name": "k", "expires_in_days": bad})).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}: {body}");
        assert!(body["error"].is_string(), "{body}");
    }
}

#[tokio::test]
async fn a_name_must_be_1_to_100_characters() {
    let k = Keys::start("keys").await;
    for bad in [String::new(), "   ".to_string(), "x".repeat(101)] {
        let (status, body) = k.create(json!({"name": bad, "expires_in_days": 30})).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad:?}: {body}");
    }
    let (status, body) = k
        .create(json!({"name": "ü".repeat(100), "expires_in_days": 30}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _) = k.create(json!({"expires_in_days": 30})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn revoking_removes_the_key() {
    let k = Keys::start("keys").await;
    let created = k.create_ok("Old").await;
    let id = created["id"].as_str().unwrap();

    assert_eq!(k.revoke(id).await, StatusCode::NO_CONTENT);

    assert_eq!(k.list().await.1["keys"], json!([]));
    assert_eq!(k.rows().await, 0);
    assert_eq!(k.revoke(id).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn another_users_key_cannot_be_revoked() {
    let owner = Keys::start("keys").await;
    let created = owner.create_ok("Mine").await;
    let stranger = owner
        .h
        .mock
        .token(&unique_user_id("keys-other"), AUDIENCE, 3600);

    let status = owner
        .revoke_as(&stranger, created["id"].as_str().unwrap())
        .await;

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(owner.rows().await, 1);
}

#[tokio::test]
async fn the_25_key_limit_holds() {
    let k = Keys::start("keys").await;
    for i in 0..25 {
        k.create_ok(&format!("k{i}")).await;
    }

    let (status, body) = k
        .create(json!({"name": "one too many", "expires_in_days": 30}))
        .await;

    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(
        body["error"],
        "you already have 25 API keys; revoke one first"
    );
    assert_eq!(k.rows().await, 25);
}

#[tokio::test]
async fn the_25_key_limit_holds_under_a_race() {
    let k = Keys::start("keys").await;
    for i in 0..24 {
        k.create_ok(&format!("k{i}")).await;
    }

    let body = json!({"name": "racer", "expires_in_days": 30});
    let (a, b) = tokio::join!(k.create(body.clone()), k.create(body));

    let mut statuses = [a.0.as_u16(), b.0.as_u16()];
    statuses.sort();
    assert_eq!(statuses, [200, 409]);
    assert_eq!(k.rows().await, 25);
}

#[tokio::test]
async fn a_free_account_cannot_create_keys_but_can_revoke_them() {
    let k = Keys::start("keys").await;
    let created = k.create_ok("Before").await;
    set_capabilities(&k.h.pool, &k.user, free()).await;

    let (status, body) = k
        .create(json!({"name": "After", "expires_in_days": 30}))
        .await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED, "{body}");
    assert_eq!(body["error"], "needs a paid plan");
    let (status, _) = k.list().await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);

    assert_eq!(
        k.revoke(created["id"].as_str().unwrap()).await,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn deleting_all_data_keeps_the_keys() {
    let k = Keys::start("keys").await;
    k.create_ok("Keep me").await;

    let response =
        k.h.client
            .delete(k.url("/sync/data"))
            .bearer_auth(&k.token)
            .json(&json!({"confirm": CONFIRM}))
            .send()
            .await
            .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(k.rows().await, 1);
}

#[tokio::test]
async fn a_key_can_be_made_read_only() {
    let k = Keys::start("keys").await;

    let (status, made) = k
        .create(json!({"name": "Dashboard", "expires_in_days": null, "read_only": true}))
        .await;
    assert_eq!(status, StatusCode::OK, "{made}");
    assert_eq!(made["read_only"], true);
    let full = k.create_ok("Script").await;
    assert_eq!(full["read_only"], false, "left out: a full key");

    let (_, body) = k.list().await;
    let listed: Vec<(&str, bool)> = body["keys"]
        .as_array()
        .unwrap()
        .iter()
        .map(|key| {
            (
                key["name"].as_str().unwrap(),
                key["read_only"].as_bool().unwrap(),
            )
        })
        .collect();
    assert!(listed.contains(&("Dashboard", true)), "{body}");
    assert!(listed.contains(&("Script", false)), "{body}");

    let (status, refused) = k
        .create(json!({"name": "X", "expires_in_days": null, "read_only": "yes"}))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(refused["error"], "read_only must be true or false");
}
