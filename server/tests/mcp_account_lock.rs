//! A limited account's assistant writes take the account lock first, before
//! any row lock, in the same order as the apps' uploads: an upload holding
//! the account lock and a tool call holding a row then cannot wait on each
//! other (issue #91).

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::{set_capabilities, unique_user_id, wait_for_a_waiter};
use serde_json::json;

#[tokio::test]
async fn a_limited_tool_waits_for_the_account_lock_before_it_locks_a_running_timer() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-lock");
    let c = seed_catalog(&h, &user).await;
    // limits, so the account lock is taken, but room above the seeded catalog
    let limited = json!({
        "version": 1, "label": "Limited",
        "limits": {"workspaces": 50, "clients": 50, "projects": 50, "tasks": null},
        "features": ["api"]
    });
    set_capabilities(&h.inner.pool, &user, limited).await;
    let token = h.token(&user);
    let started = h
        .call(&token, "start_timer", json!({"task_id": c.open}))
        .await;
    assert!(!started.is_error, "{}", started.text);
    let entry: String = sqlx::query_scalar(
        "SELECT id FROM time_entries WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
    )
    .bind(&user)
    .fetch_one(&h.inner.pool)
    .await
    .unwrap();

    // An upload of the account holds its lock, as `routes/upload.rs` takes it.
    let mut upload = h.inner.pool.acquire().await.unwrap();
    sqlx::query("SELECT pg_advisory_lock(hashtextextended($1, 0))")
        .bind(&user)
        .execute(&mut *upload)
        .await
        .unwrap();

    let stop = h.call(&token, "stop_all_timers", json!({}));
    tokio::pin!(stop);
    tokio::time::timeout(std::time::Duration::from_secs(30), async {
        tokio::select! {
            answer = &mut stop => panic!("the tool did not wait for the account lock: {}", answer.text),
            () = wait_for_a_waiter(&mut upload) => {}
        }
    })
    .await
    .expect("the tool neither finished nor waited for the account lock");

    // While the tool waits, the upload can still lock the running entry: the
    // tool has locked no row yet, so nothing waits in a circle.
    let mut tx = h.inner.pool.begin().await.unwrap();
    let free_row = sqlx::query("SELECT id FROM time_entries WHERE id = $1 FOR UPDATE NOWAIT")
        .bind(&entry)
        .execute(&mut *tx)
        .await;
    tx.rollback().await.unwrap();
    sqlx::query("SELECT pg_advisory_unlock(hashtextextended($1, 0))")
        .bind(&user)
        .execute(&mut *upload)
        .await
        .unwrap();
    assert!(
        free_row.is_ok(),
        "the tool locked the running entry before the account lock: {free_row:?}"
    );

    let answer = stop.await;
    assert!(!answer.is_error, "{}", answer.text);
    let ended: Option<String> =
        sqlx::query_scalar("SELECT end_time FROM time_entries WHERE id = $1")
            .bind(&entry)
            .fetch_one(&h.inner.pool)
            .await
            .unwrap();
    assert!(ended.is_some(), "the timer was not stopped");
}
