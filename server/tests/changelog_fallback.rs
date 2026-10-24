//! `changelog::record_rejected` never fails the request: a log row Postgres
//! cannot store is retried with `changed = {}` and NUL-free identifiers, and
//! if even that cannot be stored the row is skipped — with the transaction
//! still usable for the rest of the batch.

mod common;

use std::collections::HashMap;

use common::{migrated_pool, unique_user_id};
use serde_json::{json, Value};
use sqlx::PgPool;
use sync_api::apply::OpContext;
use sync_api::capabilities::Capabilities;
use sync_api::changelog::{self, Entry, Status};

async fn logged(pool: &PgPool, user_id: &str) -> Vec<Value> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object('table', table_name, 'row', row_id, 'operation', operation, \
                'status', status, 'changed', changed) \
         FROM sync_change_log WHERE user_id = $1 ORDER BY seq",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .expect("reading the log back")
}

#[tokio::test]
async fn an_unstorable_rejected_row_is_logged_with_empty_changes_and_sanitised_identifiers() {
    let pool = migrated_pool().await;
    let user = unique_user_id("fallback");
    let columns = HashMap::new();
    let ctx = OpContext {
        user_id: &user,
        device_id: "d",
        client_id: "c",
        columns: &columns,
        capabilities: &Capabilities::unlimited(),
    };
    let changed = json!({ "notes": "a\u{0000}b" });
    let entry = Entry {
        op_id: 1,
        table: "ta\u{0000}sks",
        row_id: "row\u{0000}1",
        operation: "PAT\u{0000}CH",
        status: Status::Rejected,
        changed: &changed,
        previous: None,
    };

    let mut tx = pool.begin().await.unwrap();
    changelog::record_rejected(&mut tx, &ctx, &entry)
        .await
        .expect("never fails the request");
    tx.commit().await.expect("the transaction is still usable");

    assert_eq!(
        logged(&pool, &user).await,
        vec![json!({
            "table": "ta\u{FFFD}sks",
            "row": "row\u{FFFD}1",
            "operation": "PAT\u{FFFD}CH",
            "status": "rejected",
            "changed": {}
        })]
    );
}

#[tokio::test]
async fn a_row_that_cannot_be_stored_at_all_is_skipped_and_the_transaction_survives() {
    let pool = migrated_pool().await;
    // A NUL in the user id: sanitising it would file the row under someone
    // else, so the fallback keeps it — and Postgres refuses it again.
    let user = format!("{}\u{0000}", unique_user_id("unstorable"));
    let columns = HashMap::new();
    let ctx = OpContext {
        user_id: &user,
        device_id: "d",
        client_id: "c",
        columns: &columns,
        capabilities: &Capabilities::unlimited(),
    };
    let changed = json!({});
    let entry = Entry {
        op_id: 1,
        table: "tasks",
        row_id: "row-1",
        operation: "PATCH",
        status: Status::Rejected,
        changed: &changed,
        previous: None,
    };

    let mut tx = pool.begin().await.unwrap();
    changelog::record_rejected(&mut tx, &ctx, &entry)
        .await
        .expect("never fails the request");
    let still_usable: i32 = sqlx::query_scalar("SELECT 1")
        .fetch_one(&mut *tx)
        .await
        .expect("usable");
    assert_eq!(still_usable, 1);
    tx.commit().await.expect("the transaction still commits");
}
