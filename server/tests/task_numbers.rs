//! Per-project task numbers (server migration 0031): the backfill that
//! numbers the tasks that existed before it, and the `tasks_assign_number`
//! trigger that numbers every task written after it, whatever the write path.
//!
//! Rows here go straight into the shared test database (no app, no upload),
//! each in a project of its own, so counts never depend on earlier runs.

mod common;

use sqlx::{PgConnection, PgPool};

use common::{migrated_pool, unique_user_id};

/// A task row with only what the table requires; `number` is left to the
/// trigger (or, with triggers off, left null).
async fn insert_task(
    conn: &mut PgConnection,
    id: &str,
    project: &str,
    user: &str,
    created_at: &str,
    deleted_at: Option<&str>,
) {
    sqlx::query(
        "INSERT INTO tasks (id, project_id, title, created_at, updated_at, deleted_at, user_id)
         VALUES ($1, $2, 'Task', $3, $3, $4, $5)",
    )
    .bind(id)
    .bind(project)
    .bind(created_at)
    .bind(deleted_at)
    .bind(user)
    .execute(conn)
    .await
    .expect("inserting a task");
}

async fn number_of(conn: &mut PgConnection, id: &str) -> Option<i64> {
    sqlx::query_scalar("SELECT number FROM tasks WHERE id = $1")
        .bind(id)
        .fetch_one(conn)
        .await
        .expect("reading a task's number")
}

/// The project's counter row: `(user_id, last_number)`, if there is one.
async fn counter_of(conn: &mut PgConnection, project: &str) -> Option<(String, i64)> {
    sqlx::query_as("SELECT user_id, last_number FROM task_number_counters WHERE project_id = $1")
        .bind(project)
        .fetch_optional(conn)
        .await
        .expect("reading a project's counter")
}

async fn connection(pool: &PgPool) -> sqlx::pool::PoolConnection<sqlx::Postgres> {
    pool.acquire().await.expect("a pooled connection")
}

const T1: &str = "2026-01-01T10:00:00.000Z";
const T2: &str = "2026-01-02T10:00:00.000Z";
const T3: &str = "2026-01-03T10:00:00.000Z";

// ---------------------------------------------------------------- backfill

/// The test harness cannot stop the migrations at 0030, so this runs the
/// backfill 0031 itself calls (`backfill_task_numbers()`) with triggers off,
/// on rows written with triggers off: the state before the migration, which
/// creates the trigger only after the backfill. It all happens in one
/// transaction that is rolled back.
#[tokio::test]
async fn migration_numbers_existing_tasks_in_creation_order() {
    let pool = migrated_pool().await;
    let mut tx = pool.begin().await.expect("a transaction");
    let user = unique_user_id("numbers-backfill");
    let p = unique_user_id("project-p");
    let q = unique_user_id("project-q");
    let (a, b, c, d) = (
        unique_user_id("task-a"),
        unique_user_id("task-b"),
        unique_user_id("task-c"),
        unique_user_id("task-d"),
    );

    // Triggers off for this transaction only: the rows arrive unnumbered.
    sqlx::query("SET LOCAL session_replication_role = replica")
        .execute(&mut *tx)
        .await
        .expect("turning triggers off");
    insert_task(&mut tx, &a, &p, &user, T2, None).await;
    insert_task(&mut tx, &b, &p, &user, T1, Some(T3)).await; // soft-deleted
    insert_task(&mut tx, &c, &p, &user, T3, None).await;
    insert_task(&mut tx, &d, &q, &user, T1, None).await;
    assert_eq!(number_of(&mut tx, &a).await, None, "the trigger was off");

    // Still without the trigger, as in the migration, which creates it after.
    sqlx::query("SELECT backfill_task_numbers()")
        .execute(&mut *tx)
        .await
        .expect("running the backfill");
    sqlx::query("SET LOCAL session_replication_role = origin")
        .execute(&mut *tx)
        .await
        .expect("turning triggers back on");

    assert_eq!(number_of(&mut tx, &b).await, Some(1), "oldest, deleted too");
    assert_eq!(number_of(&mut tx, &a).await, Some(2));
    assert_eq!(number_of(&mut tx, &c).await, Some(3));
    assert_eq!(number_of(&mut tx, &d).await, Some(1), "Q counts on its own");
    assert_eq!(counter_of(&mut tx, &p).await, Some((user.clone(), 3)));
    assert_eq!(counter_of(&mut tx, &q).await, Some((user.clone(), 1)));

    // The next task in P carries on after the backfilled ones.
    let e = unique_user_id("task-e");
    insert_task(&mut tx, &e, &p, &user, T3, None).await;
    assert_eq!(number_of(&mut tx, &e).await, Some(4));

    tx.rollback().await.expect("rolling back");
}

// ---------------------------------------------------------------- trigger

#[tokio::test]
async fn an_insert_takes_the_next_number_in_its_project() {
    let pool = migrated_pool().await;
    let mut conn = connection(&pool).await;
    let user = unique_user_id("numbers-insert");
    let p = unique_user_id("project-p");
    let q = unique_user_id("project-q");

    let mut numbers = Vec::new();
    for _ in 0..3 {
        let id = unique_user_id("task");
        insert_task(&mut conn, &id, &p, &user, T1, None).await;
        numbers.push(number_of(&mut conn, &id).await);
    }
    assert_eq!(numbers, vec![Some(1), Some(2), Some(3)]);

    let first_in_q = unique_user_id("task");
    insert_task(&mut conn, &first_in_q, &q, &user, T1, None).await;
    assert_eq!(number_of(&mut conn, &first_in_q).await, Some(1));
}

#[tokio::test]
async fn the_counter_row_belongs_to_the_tasks_user() {
    let pool = migrated_pool().await;
    let mut conn = connection(&pool).await;
    let user = unique_user_id("numbers-counter");
    let p = unique_user_id("project-p");

    assert_eq!(counter_of(&mut conn, &p).await, None);
    insert_task(&mut conn, &unique_user_id("task"), &p, &user, T1, None).await;
    insert_task(&mut conn, &unique_user_id("task"), &p, &user, T1, None).await;
    assert_eq!(counter_of(&mut conn, &p).await, Some((user, 2)));
}

#[tokio::test]
async fn a_number_written_by_the_client_is_replaced() {
    let pool = migrated_pool().await;
    let mut conn = connection(&pool).await;
    let user = unique_user_id("numbers-client");
    let p = unique_user_id("project-p");
    let id = unique_user_id("task");

    sqlx::query(
        "INSERT INTO tasks (id, project_id, title, created_at, updated_at, user_id, number)
         VALUES ($1, $2, 'Task', $3, $3, $4, 99)",
    )
    .bind(&id)
    .bind(&p)
    .bind(T1)
    .bind(&user)
    .execute(&mut *conn)
    .await
    .expect("inserting a task with a number");
    assert_eq!(number_of(&mut conn, &id).await, Some(1));

    sqlx::query("UPDATE tasks SET number = 42 WHERE id = $1")
        .bind(&id)
        .execute(&mut *conn)
        .await
        .expect("updating the number");
    assert_eq!(
        number_of(&mut conn, &id).await,
        Some(1),
        "nothing changes it"
    );
    assert_eq!(counter_of(&mut conn, &p).await, Some((user, 1)));
}

/// An upsert of a row that is already there (a resync, a restore) keeps the
/// row's number and leaves the counter alone.
#[tokio::test]
async fn an_upsert_of_an_existing_task_keeps_its_number() {
    let pool = migrated_pool().await;
    let mut conn = connection(&pool).await;
    let user = unique_user_id("numbers-upsert");
    let p = unique_user_id("project-p");
    let id = unique_user_id("task");
    insert_task(&mut conn, &id, &p, &user, T1, None).await;

    sqlx::query(
        "INSERT INTO tasks (id, project_id, title, created_at, updated_at, user_id)
         VALUES ($1, $2, 'Again', $3, $3, $4)
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title,
           project_id = EXCLUDED.project_id, number = EXCLUDED.number",
    )
    .bind(&id)
    .bind(&p)
    .bind(T2)
    .bind(&user)
    .execute(&mut *conn)
    .await
    .expect("upserting the task");

    assert_eq!(number_of(&mut conn, &id).await, Some(1));
    assert_eq!(counter_of(&mut conn, &p).await, Some((user, 1)));
}

#[tokio::test]
async fn moving_a_task_to_another_project_numbers_it_there() {
    let pool = migrated_pool().await;
    let mut conn = connection(&pool).await;
    let user = unique_user_id("numbers-move");
    let p = unique_user_id("project-p");
    let q = unique_user_id("project-q");
    insert_task(&mut conn, &unique_user_id("task"), &q, &user, T1, None).await;
    let id = unique_user_id("task");
    insert_task(&mut conn, &id, &p, &user, T1, None).await;

    sqlx::query("UPDATE tasks SET project_id = $2 WHERE id = $1")
        .bind(&id)
        .bind(&q)
        .execute(&mut *conn)
        .await
        .expect("moving the task");

    assert_eq!(number_of(&mut conn, &id).await, Some(2));
    assert_eq!(counter_of(&mut conn, &q).await, Some((user.clone(), 2)));
    assert_eq!(
        counter_of(&mut conn, &p).await,
        Some((user, 1)),
        "the old project's number is not given out again"
    );
}
