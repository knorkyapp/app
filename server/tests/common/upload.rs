//! Helpers for the `POST /sync/upload` tests: a running app with a mock
//! issuer, a way to post a batch the way the desktop connector does, op
//! builders for the rows these tests touch, and read-backs of the mirrored
//! tables and `sync_change_log` through a separate connection.
//!
//! These tests run against the shared compose Postgres, so every user id,
//! row id and client id is made unique per test (see `unique_user_id`).

use std::net::SocketAddr;

use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::task::JoinHandle;

use super::{
    database_url, spawn_app, spawn_app_on, test_config, unique_user_id, MockIssuer, AUDIENCE,
};

/// The upload protocol version this service speaks.
pub const PROTOCOL: &str = sync_api::routes::upload::PROTOCOL_VERSION;

/// A running app, its mock issuer, and a pool for seeding and reading back.
pub struct Harness {
    pub addr: SocketAddr,
    pub client: reqwest::Client,
    pub mock: MockIssuer,
    pub pool: PgPool,
    _server: JoinHandle<()>,
}

/// One signed-in device: a user, its token, and the device/client ids its
/// uploads carry.
///
/// Also the user's fixture parents — a workspace, a project in it, a task in
/// that and a tag — which [`Harness::upload`] makes sure exist before every
/// upload: the API refuses a row whose parent this user does not have
/// (`apply::parents`), and most tests only care about the row itself. Their
/// ids come from the user's, so two devices of one user share them.
pub struct Device {
    pub user_id: String,
    pub token: String,
    pub device_id: String,
    pub client_id: String,
    pub workspace: String,
    pub project: String,
    pub task: String,
    pub tag: String,
}

impl Harness {
    pub async fn start() -> Harness {
        Harness::start_with_database_url(database_url()).await
    }

    /// Like [`start`](Harness::start), but the app's own pool connects with
    /// `app_database_url` instead of the plain test `DATABASE_URL` — for a
    /// test that needs every connection the app opens to carry extra libpq
    /// options (e.g. a short `lock_timeout`, via `?options=-c%20lock_timeout%3D…`).
    /// The read-back pool always uses the plain `DATABASE_URL`: assertions
    /// reading a row or the log back must never themselves trip the timeout
    /// under test.
    pub async fn start_with_database_url(app_database_url: String) -> Harness {
        let mock = MockIssuer::start().await;
        let mut config = test_config(mock.base_url(), AUDIENCE, None);
        config.database_url = app_database_url;
        Harness::from_parts(mock, config).await
    }

    /// The app spawned with `config`, signing in through `mock`. The
    /// read-back pool connects with the plain `DATABASE_URL`.
    pub async fn from_parts(mock: MockIssuer, config: sync_api::Config) -> Harness {
        let served = spawn_app(config).await;
        Harness::serving(mock, served).await
    }

    /// Like [`from_parts`](Harness::from_parts), serving on `listener`,
    /// which the caller bound already (see `spawn_app_on`).
    pub async fn from_parts_on(
        mock: MockIssuer,
        config: sync_api::Config,
        listener: tokio::net::TcpListener,
    ) -> Harness {
        let served = spawn_app_on(config, listener).await;
        Harness::serving(mock, served).await
    }

    async fn serving(mock: MockIssuer, (addr, server): (SocketAddr, JoinHandle<()>)) -> Harness {
        let pool = PgPool::connect(&database_url())
            .await
            .expect("connecting the test's read-back pool");
        Harness {
            addr,
            client: reqwest::Client::new(),
            mock,
            pool,
            _server: server,
        }
    }

    /// A new device for `user_id`, with its own device and client ids.
    pub fn device(&self, user_id: &str, label: &str) -> Device {
        Device {
            user_id: user_id.to_string(),
            token: self.mock.token(user_id, AUDIENCE, 300),
            device_id: unique_user_id(&format!("{label}-device")),
            client_id: unique_user_id(&format!("{label}-client")),
            workspace: format!("{user_id}-fixture-workspace"),
            project: format!("{user_id}-fixture-project"),
            task: format!("{user_id}-fixture-task"),
            tag: format!("{user_id}-fixture-tag"),
        }
    }

    /// Writes `device`'s fixture parents straight into Postgres, unless
    /// they are there already. Not through the API: they are not what any
    /// test is about, so they leave no change-log rows.
    pub async fn seed_fixture_parents(&self, device: &Device) {
        let rows = [
            ("workspaces", "INSERT INTO workspaces (id, name, color, created_at, updated_at, user_id)                             VALUES ($1, 'Fixture', '#000', $2, $2, $3) ON CONFLICT (id) DO NOTHING", &device.workspace, None),
            ("projects", "INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at, user_id)                           VALUES ($1, $4, 'Fixture', '#000', $2, $2, $3) ON CONFLICT (id) DO NOTHING", &device.project, Some(&device.workspace)),
            ("tasks", "INSERT INTO tasks (id, project_id, title, created_at, updated_at, user_id)                        VALUES ($1, $4, 'Fixture', $2, $2, $3) ON CONFLICT (id) DO NOTHING", &device.task, Some(&device.project)),
            ("tags", "INSERT INTO tags (id, workspace_id, name, color, created_at, updated_at, user_id)                       VALUES ($1, $4, 'Fixture', '#000', $2, $2, $3) ON CONFLICT (id) DO NOTHING", &device.tag, Some(&device.workspace)),
        ];
        for (table, sql, id, parent) in rows {
            let query = sqlx::query(sql)
                .bind(id)
                .bind("2026-01-01T00:00:00.000Z")
                .bind(&device.user_id);
            let query = match parent {
                Some(parent) => query.bind(parent),
                None => query,
            };
            query
                .execute(&self.pool)
                .await
                .unwrap_or_else(|e| panic!("seeding the fixture {table} row: {e}"));
        }
    }

    /// Posts `ops` as `device`, with every protocol header set, after
    /// [`Self::seed_fixture_parents`].
    pub async fn upload(&self, device: &Device, ops: Value) -> (reqwest::StatusCode, Value) {
        self.upload_as(device, PROTOCOL, ops).await
    }

    /// [`Self::upload`] from an app speaking upload protocol `protocol`.
    pub async fn upload_as(
        &self,
        device: &Device,
        protocol: &str,
        ops: Value,
    ) -> (reqwest::StatusCode, Value) {
        self.seed_fixture_parents(device).await;
        let response = self
            .client
            .post(self.url())
            .header(
                reqwest::header::AUTHORIZATION,
                format!("Bearer {}", device.token),
            )
            .header("X-Sync-Protocol", protocol)
            .header("X-Sync-Device", &device.device_id)
            .header("X-Sync-Client", &device.client_id)
            .json(&json!({ "ops": ops }))
            .send()
            .await
            .expect("the test app responds");
        let status = response.status();
        let body = response.json().await.unwrap_or(Value::Null);
        (status, body)
    }

    /// Posts `ops` and asserts a `200`, returning the per-op results.
    pub async fn upload_ok(&self, device: &Device, ops: Value) -> Vec<Value> {
        let (status, body) = self.upload(device, ops).await;
        assert_eq!(status, reqwest::StatusCode::OK, "upload failed: {body}");
        body["results"].as_array().expect("a results array").clone()
    }

    pub fn url(&self) -> String {
        format!("http://{}/sync/upload", self.addr)
    }

    /// `GET /sync/history?table=<table>&rowId=<row_id>` as `device`, parsed
    /// as JSON. `table` and `row_id` are always plain test-generated
    /// identifiers (see `unique_user_id`/`new_id`), so this builds the query
    /// string directly rather than pulling in a percent-encoder.
    pub async fn history(
        &self,
        device: &Device,
        table: &str,
        row_id: &str,
    ) -> (reqwest::StatusCode, Value) {
        let response = self
            .client
            .get(format!(
                "http://{}/sync/history?table={table}&rowId={row_id}",
                self.addr
            ))
            .header(
                reqwest::header::AUTHORIZATION,
                format!("Bearer {}", device.token),
            )
            .send()
            .await
            .expect("the test app responds");
        let status = response.status();
        let body = response.json().await.unwrap_or(Value::Null);
        (status, body)
    }

    /// The whole row as JSON, minus `server_updated_at` (which moves on every
    /// write), or `None` if there is no row with this id.
    pub async fn row(&self, table: &str, id: &str) -> Option<Value> {
        let sql = format!("SELECT to_jsonb(t) - 'server_updated_at' FROM {table} t WHERE id = $1");
        sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .expect("reading a row back")
    }

    /// Every `sync_change_log` row for one table row, oldest first, as
    /// `{status, operation, changed, previous, device_id, client_id, op_id}`.
    pub async fn log(&self, table: &str, row_id: &str) -> Vec<Value> {
        sqlx::query_scalar(
            "SELECT jsonb_build_object('status', status, 'operation', operation, \
                    'changed', changed, 'previous', previous, 'device_id', device_id, \
                    'client_id', client_id, 'op_id', op_id, 'user_id', user_id, \
                    'client_time', client_time) \
             FROM sync_change_log WHERE table_name = $1 AND row_id = $2 ORDER BY seq",
        )
        .bind(table)
        .bind(row_id)
        .fetch_all(&self.pool)
        .await
        .expect("reading the change log back")
    }

    /// How many log rows `user_id` has in total.
    pub async fn log_count(&self, user_id: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM sync_change_log WHERE user_id = $1")
            .bind(user_id)
            .fetch_one(&self.pool)
            .await
            .expect("counting log rows")
    }
}

pub fn applied() -> Value {
    json!({ "status": "applied" })
}

/// A fresh row id, unique across runs against the shared database.
pub fn new_id(label: &str) -> String {
    unique_user_id(label)
}

pub fn put(op_id: i64, table: &str, id: &str, data: Value) -> Value {
    json!({ "opId": op_id, "op": "PUT", "table": table, "id": id, "data": data, "metadata": null })
}

pub fn patch(op_id: i64, table: &str, id: &str, data: Value) -> Value {
    json!({ "opId": op_id, "op": "PATCH", "table": table, "id": id, "data": data, "metadata": null })
}

/// `op` with PowerSync's per-op metadata set (`"backfill"`, `"restore"`).
pub fn with_metadata(mut op: Value, metadata: &str) -> Value {
    op["metadata"] = json!(metadata);
    op
}

pub fn ignored(reason: &str) -> Value {
    json!({ "status": "ignored", "reason": reason })
}

pub fn delete(op_id: i64, table: &str, id: &str) -> Value {
    json!({ "opId": op_id, "op": "DELETE", "table": table, "id": id, "data": null, "metadata": null })
}

/// A PUT of a complete new task in `device`'s fixture project, as the app's
/// insert trigger would queue it.
pub fn task_put(device: &Device, op_id: i64, id: &str, title: &str) -> Value {
    put(
        op_id,
        "tasks",
        id,
        json!({
            "project_id": device.project,
            "parent_id": null,
            "title": title,
            "estimate_minutes": null,
            "billable": 1,
            "done": 0,
            "notes": "",
            "sort_order": 0,
            "hourly_rate_cents": null,
            "created_at": "2026-09-01T10:00:00.000Z",
            "updated_at": "2026-09-01T10:00:00.000Z",
            "deleted_at": null
        }),
    )
}

/// A PUT of a running time entry (no `end_time`) on `device`'s fixture
/// task, owned by `owner_device`.
pub fn running_entry_put(device: &Device, op_id: i64, id: &str, owner_device: &str) -> Value {
    put(
        op_id,
        "time_entries",
        id,
        json!({
            "task_id": device.task,
            "note": "",
            "start_time": "2026-09-01T09:00:00.000Z",
            "end_time": null,
            "duration_ms": 0,
            "created_at": "2026-09-01T09:00:00.000Z",
            "updated_at": "2026-09-01T09:00:00.000Z",
            "deleted_at": null,
            "owner_device_id": owner_device,
            "heartbeat_at": "2026-09-01T09:00:00.000Z"
        }),
    )
}

/// A PUT of a `task_links` row.
pub fn link_put(op_id: i64, id: &str, task_id: &str, source: &str, external_id: &str) -> Value {
    put(
        op_id,
        "task_links",
        id,
        json!({
            "task_id": task_id,
            "source": source,
            "external_id": external_id,
            "identifier": "ZEI-1",
            "url": "https://example.test/ZEI-1",
            "linked_at": "2026-09-01T10:00:00.000Z"
        }),
    )
}

/// The `status` of every result, for compact assertions.
pub fn statuses(results: &[Value]) -> Vec<String> {
    results
        .iter()
        .map(|r| r["status"].as_str().unwrap_or("?").to_string())
        .collect()
}
