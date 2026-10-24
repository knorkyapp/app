//! Storing an account's capabilities: one row per account, the server's
//! default for an account without one.

mod common;

use common::{migrated_pool, unique_user_id};
use serde_json::json;
use sync_api::capabilities::{store, Capabilities};

fn free() -> Capabilities {
    Capabilities::parse(&json!({
        "version": 1,
        "label": "Free",
        "limits": {"workspaces": 1, "clients": 1, "projects": 1, "tasks": null},
        "features": [],
    }))
    .expect("the free document parses")
}

fn pro() -> Capabilities {
    Capabilities::parse(&json!({
        "version": 1,
        "label": "Pro",
        "limits": {"workspaces": null, "clients": null, "projects": null, "tasks": null},
        "features": ["client-share"],
    }))
    .expect("the pro document parses")
}

#[tokio::test]
async fn an_account_without_a_row_gets_the_default() {
    let pool = migrated_pool().await;
    let user = unique_user_id("caps-none");
    let mut conn = pool.acquire().await.unwrap();

    let loaded = store::load(&mut conn, &user, &free()).await.unwrap();

    assert_eq!(loaded, free());
}

#[tokio::test]
async fn a_saved_value_wins_over_the_default() {
    let pool = migrated_pool().await;
    let user = unique_user_id("caps-saved");

    store::save(&pool, &user, &pro()).await.unwrap();
    let mut conn = pool.acquire().await.unwrap();
    let loaded = store::load(&mut conn, &user, &free()).await.unwrap();

    assert_eq!(loaded, pro());
}

#[tokio::test]
async fn saving_again_replaces() {
    let pool = migrated_pool().await;
    let user = unique_user_id("caps-again");

    store::save(&pool, &user, &pro()).await.unwrap();
    store::save(&pool, &user, &free()).await.unwrap();

    let mut conn = pool.acquire().await.unwrap();
    // A default that differs from both, so only the stored row can match.
    let loaded = store::load(&mut conn, &user, &Capabilities::unlimited())
        .await
        .unwrap();
    assert_eq!(loaded, free());

    let rows: i64 =
        sqlx::query_scalar("SELECT count(*) FROM account_capabilities WHERE user_id = $1")
            .bind(&user)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(rows, 1);
}

#[tokio::test]
async fn a_stored_row_that_no_longer_parses_falls_back_to_the_default() {
    let pool = migrated_pool().await;
    let user = unique_user_id("caps-stale");
    sqlx::query("INSERT INTO account_capabilities (user_id, capabilities) VALUES ($1, $2)")
        .bind(&user)
        .bind(json!({"version": 99}))
        .execute(&pool)
        .await
        .unwrap();
    let mut conn = pool.acquire().await.unwrap();

    let loaded = store::load(&mut conn, &user, &free()).await.unwrap();

    assert_eq!(loaded, free());
}
