//! The pieces the two-device scenarios stand on: the sync API running
//! in-process, devices that each own a real database file, a real
//! `SyncController` and a network link that can be cut, and a bounded wait
//! that says what every device holds when it gives up.
//!
//! **Offline is a cut network, not `disconnect()`.** Each device reaches the
//! API and PowerSync only through its own two loopback proxies; going
//! offline drops every new connection as soon as it is accepted, and the
//! open ones, so the device's uploads and its download stream fail exactly
//! as they do when a laptop loses its Wi-Fi, and the SDK's own retry brings
//! them back. The SDK's `disconnect()` cannot stand in for that: it stops
//! sync for good, where a lost network is something the SDK retries.

use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};

use app_lib::auth::access::{AccessTokenSource, BoxFuture};
use app_lib::auth::session::Session;
use app_lib::auth::AuthError;
use app_lib::db_handle::AppDb;
use app_lib::sync::controller::{
    FirstRunChoice, SyncController, SyncEvents, SyncMarkers, SyncStatusView,
};
use app_lib::sync::http::{AccountStatus, Api, ChangeRecord};
use rusqlite::Connection;
use sync_api::test_support::{fresh_signing_key, spawn_app, MockIssuer};
use sync_api::Config;
use tempfile::TempDir;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio::task::JoinHandle;

/// Where the key-set instance of the API listens. Fixed, because the
/// PowerSync container fetches its key set from here
/// (`docker/e2e/compose.e2e.yml`). Loopback only: Docker Desktop forwards
/// `host.docker.internal` to the host's loopback, so nothing outside this
/// machine can reach the test API.
const JWKS_BIND: &str = "127.0.0.1:18080";
/// PowerSync as the compose file publishes it on the host.
const POWERSYNC_ADDR: &str = "127.0.0.1:8090";
/// Must match `client_auth.audience` in `docker/powersync/service.yaml`.
const POWERSYNC_AUDIENCE: &str = "powersync";
/// The `aud` of the mock Logto access tokens, and the API's resource.
const API_RESOURCE: &str = "https://api.example.e2e";

/// Every wait gives up after this long.
pub const WAIT: Duration = Duration::from_secs(30);
const POLL: Duration = Duration::from_millis(200);

/// The tables whose row counts a timeout prints.
const COUNTED: [&str; 6] = [
    "workspaces",
    "clients",
    "projects",
    "tasks",
    "time_entries",
    "task_links",
];

/// The mock issuer, the signing key every API instance shares, and the one
/// account every device signs in to — a fresh `sub` per run, so no run sees
/// another's rows.
pub struct Stack {
    issuer: Arc<MockIssuer>,
    database_url: String,
    signing_key: String,
    pub sub: String,
    _jwks: JoinHandle<()>,
}

impl Stack {
    /// Starts the API instance PowerSync fetches its key set from. Each
    /// device gets an instance of its own ([`Device::open`]) with the same
    /// key, so the tokens any of them mints verify against this key set.
    pub async fn start(database_url: String) -> Self {
        let issuer = Arc::new(MockIssuer::start().await);
        let signing_key = fresh_signing_key();
        let sub = format!("e2e-{}", uuid::Uuid::new_v4());
        let config = config(
            &issuer,
            &database_url,
            &signing_key,
            JWKS_BIND,
            "http://unused.invalid",
        );
        let (_, jwks) = spawn_app(config).await;
        Self {
            issuer,
            database_url,
            signing_key,
            sub,
            _jwks: jwks,
        }
    }

    fn tokens(&self) -> Arc<dyn AccessTokenSource> {
        Arc::new(MockTokens {
            issuer: self.issuer.clone(),
            sub: self.sub.clone(),
        })
    }

    fn session(&self, api_url: &str) -> Session {
        Session {
            endpoint: self.issuer.base_url().to_string(),
            client_id: "e2e-client".to_string(),
            subject: self.sub.clone(),
            email: None,
            name: None,
            refresh_token: "unused: the mock token source never refreshes".to_string(),
            resource: Some(API_RESOURCE.to_string()),
            api_url: Some(api_url.to_string()),
        }
    }
}

fn config(
    issuer: &MockIssuer,
    database_url: &str,
    signing_key: &str,
    bind: &str,
    powersync_url: &str,
) -> Config {
    Config {
        database_url: database_url.to_string(),
        bind: bind.to_string(),
        oidc_issuer: issuer.base_url().to_string(),
        oidc_fetch_base: None,
        api_resource: API_RESOURCE.to_string(),
        signing_key_pem: signing_key.to_string(),
        powersync_public_url: powersync_url.to_string(),
        powersync_audience: POWERSYNC_AUDIENCE.to_string(),
        trust_proxy_header: false,
        cors_allowed_origins: Vec::new(),
        integration_key_secret: None,
        linear_api_url: sync_api::config::DEFAULT_LINEAR_API_URL.to_string(),
        github_api_url: sync_api::config::DEFAULT_GITHUB_API_URL.to_string(),
        ai_api_urls: sync_api::config::AiApiUrls::default(),
        mcp_resource: None,
        default_capabilities: sync_api::capabilities::Capabilities::unlimited(),
        capabilities_client_id: None,
        account_upgrade_url: None,
        account_manage_url: None,
        openai_apps_challenge: None,
        logto_admin: None,
    }
}

/// Mock-issuer access tokens for the run's account. A "forced refresh" is
/// just a new token: the mock signs as many as it is asked for.
struct MockTokens {
    issuer: Arc<MockIssuer>,
    sub: String,
}

impl AccessTokenSource for MockTokens {
    fn access_token<'a>(
        &'a self,
        _force_refresh: bool,
        _rejected: Option<&'a str>,
    ) -> BoxFuture<'a, Result<String, AuthError>> {
        let token = self.issuer.token(&self.sub, API_RESOURCE, 3600);
        Box::pin(async move { Ok(token) })
    }
}

/// The frontend is not here: statuses go nowhere. The controller's own
/// `latest_status` is what a timeout prints. A new PowerSync address
/// connects again, as the app's `TauriSyncEvents` does: a device starts
/// without one, as a fresh install does, so the first token names it.
#[derive(Default)]
struct DeviceEvents {
    device: OnceLock<(Weak<SyncController>, Weak<AppDb>)>,
}

impl SyncEvents for DeviceEvents {
    fn status(&self, _view: &SyncStatusView) {}
    fn applied(&self) {}
    fn service_moved(&self) {
        let Some((sync, db)) = self.device.get().cloned() else {
            return;
        };
        eprintln!("sync_two_devices: the API named the PowerSync address, connecting again");
        tokio::spawn(async move {
            if let (Some(sync), Some(db)) = (sync.upgrade(), db.upgrade()) {
                if let Err(e) = sync.reconnect(&db).await {
                    eprintln!("sync_two_devices: connecting to the new PowerSync address: {e}");
                }
            }
        });
    }
}

/// The settings-store flags, in memory.
#[derive(Default)]
struct Markers {
    needs_resync: AtomicBool,
    paused_for: Mutex<Option<u32>>,
    enabled_for: Mutex<Option<String>>,
    /// The API address and the PowerSync address it names.
    service_endpoint: Mutex<Option<(String, String)>>,
}

impl SyncMarkers for Markers {
    fn needs_resync(&self) -> bool {
        self.needs_resync.load(Ordering::SeqCst)
    }

    fn set_needs_resync(&self, needed: bool) {
        self.needs_resync.store(needed, Ordering::SeqCst);
    }

    fn paused_for(&self) -> Option<u32> {
        *self.paused_for.lock().unwrap()
    }

    fn set_paused_for(&self, protocol: Option<u32>) {
        *self.paused_for.lock().unwrap() = protocol;
    }

    fn enabled_for(&self) -> Option<String> {
        self.enabled_for.lock().unwrap().clone()
    }

    fn set_enabled_for(&self, subject: Option<&str>) {
        *self.enabled_for.lock().unwrap() = subject.map(str::to_string);
    }

    fn service_endpoint(&self, api_url: &str) -> Option<String> {
        match &*self.service_endpoint.lock().unwrap() {
            Some((api, endpoint)) if api == api_url => Some(endpoint.clone()),
            _ => None,
        }
    }

    fn set_service_endpoint(&self, api_url: &str, endpoint: &str) {
        *self.service_endpoint.lock().unwrap() = Some((api_url.to_string(), endpoint.to_string()));
    }
}

/// A device's network: while down, its proxies accept each new connection
/// and drop it at once (the client sees it reset), and drop the open ones.
/// Counts every byte the device sends, so a test can tell whether a device
/// talked to the server at all.
struct Link {
    online: watch::Sender<bool>,
    sent: Arc<AtomicU64>,
}

impl Link {
    fn new() -> Self {
        Self {
            online: watch::channel(true).0,
            sent: Arc::new(AtomicU64::new(0)),
        }
    }

    fn set(&self, online: bool) {
        self.online.send_replace(online);
    }

    fn is_up(&self) -> bool {
        *self.online.borrow()
    }

    /// Forwards a fresh loopback port to `upstream` while the link is up.
    /// Returns the port as a URL.
    async fn proxy(&self, upstream: String) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("a loopback port for a proxy");
        let addr = listener.local_addr().expect("the proxy's address");
        let online = self.online.subscribe();
        let sent = self.sent.clone();
        tokio::spawn(async move {
            while let Ok((inbound, _)) = listener.accept().await {
                // Down: the accepted connection is dropped at once.
                if *online.borrow() {
                    tokio::spawn(forward(
                        inbound,
                        upstream.clone(),
                        online.clone(),
                        sent.clone(),
                    ));
                }
            }
        });
        format!("http://{addr}")
    }
}

/// Copies bytes both ways until both sides are done or the link goes down,
/// counting what the device sends.
async fn forward(
    inbound: TcpStream,
    upstream: String,
    mut online: watch::Receiver<bool>,
    sent: Arc<AtomicU64>,
) {
    let Ok(outbound) = TcpStream::connect(&upstream).await else {
        return;
    };
    let (mut from_device, mut to_device) = inbound.into_split();
    let (mut from_server, mut to_server) = outbound.into_split();
    let up = async {
        let mut buf = vec![0u8; 16 * 1024];
        loop {
            match from_device.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    sent.fetch_add(n as u64, Ordering::SeqCst);
                    if to_server.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            }
        }
        let _ = to_server.shutdown().await;
    };
    let down = async {
        let _ = tokio::io::copy(&mut from_server, &mut to_device).await;
        let _ = to_device.shutdown().await;
    };
    let cut = async {
        while online.changed().await.is_ok() {
            if !*online.borrow() {
                return;
            }
        }
    };
    tokio::select! {
        _ = async { tokio::join!(up, down) } => {}
        _ = cut => {}
    }
}

/// One installation of the app: its own database file, device id, sync
/// controller and network, signed in to the run's account.
pub struct Device {
    pub name: &'static str,
    pub id: String,
    pub db: Arc<AppDb>,
    sync: Arc<SyncController>,
    tokens: Arc<dyn AccessTokenSource>,
    session: Session,
    api_url: String,
    link: Link,
    _api: JoinHandle<()>,
    dir: TempDir,
}

impl Device {
    /// A new database, as a fresh install has it — not yet syncing — with an
    /// API instance of its own. The device reaches that API and PowerSync
    /// only through its [`Link`].
    pub async fn open(stack: &Stack, name: &'static str) -> Self {
        let link = Link::new();
        let powersync_url = link.proxy(POWERSYNC_ADDR.to_string()).await;
        let api_config = config(
            &stack.issuer,
            &stack.database_url,
            &stack.signing_key,
            "127.0.0.1:0",
            &powersync_url,
        );
        let (api_addr, api) = spawn_app(api_config).await;
        let api_url = link.proxy(api_addr.to_string()).await;

        let dir = tempfile::tempdir().expect("a temporary directory for the database");
        let opened = app_lib::db::open(dir.path().join(app_lib::identity::DB_FILE_NAME))
            .await
            .unwrap_or_else(|e| panic!("{name}: opening the database: {e}"));
        let id = format!("{name}-{}", uuid::Uuid::new_v4());
        let events = Arc::new(DeviceEvents::default());
        let sync = Arc::new(SyncController::new(
            id.clone(),
            events.clone(),
            Arc::new(Markers::default()),
        ));
        let db = Arc::new(AppDb::new(opened));
        let _ = events
            .device
            .set((Arc::downgrade(&sync), Arc::downgrade(&db)));
        Self {
            name,
            id,
            db,
            sync,
            tokens: stack.tokens(),
            session: stack.session(&api_url),
            api_url,
            link,
            _api: api,
            dir,
        }
    }

    /// The first sign-in: turn sync on, treating local rows as `choice` says.
    pub async fn enable(&self, choice: FirstRunChoice) {
        self.sync
            .enable(&self.db, self.tokens.clone(), &self.session, choice)
            .await
            .unwrap_or_else(|e| panic!("{}: enabling sync: {e}", self.name));
    }

    /// Cuts this device's network: the API and PowerSync become unreachable
    /// and open connections drop. Sync stays on; local writes keep queueing.
    pub fn go_offline(&self) {
        self.link.set(false);
    }

    /// Restores the network. The SDK's own retry reconnects and uploads.
    pub fn go_online(&self) {
        self.link.set(true);
    }

    /// Bytes this device has sent to the API and PowerSync so far.
    pub fn bytes_sent(&self) -> u64 {
        self.link.sent.load(Ordering::SeqCst)
    }

    /// Sign-out, the real path: `SyncController::disable`.
    pub async fn sign_out(&self) {
        self.sync
            .disable(&self.db, false)
            .await
            .unwrap_or_else(|e| panic!("{}: signing out: {e}", self.name));
    }

    /// Stops the SDK without the controller — `AppDb::disconnect`, what a
    /// command that is about to run DDL on the writer does.
    pub async fn halt_sdk(&self) {
        self.db
            .disconnect()
            .await
            .unwrap_or_else(|e| panic!("{}: disconnecting: {e}", self.name));
    }

    /// Resync from the server: `SyncController::reset`, the real halt,
    /// forget and start.
    pub async fn reset(&self) {
        self.sync
            .reset(&self.db, false)
            .await
            .unwrap_or_else(|e| panic!("{}: resyncing: {e}", self.name));
    }

    /// Connects again the way a launch does: `SyncController::resume`.
    pub async fn resume(&self) {
        let connected = self
            .sync
            .resume(&self.db, self.tokens.clone(), Some(&self.session), None)
            .await
            .unwrap_or_else(|e| panic!("{}: resuming: {e}", self.name));
        assert!(connected, "{}: resume did not connect", self.name);
    }

    /// Disconnects and gives up everything but the database's directory.
    ///
    /// The caller keeps the directory until after the runtime is gone, then
    /// removes it: the controller and the database handle still hold the
    /// file until they are dropped.
    pub async fn shut_down(self) -> TempDir {
        self.link.set(false);
        if let Err(e) = self.db.disconnect().await {
            eprintln!("{}: disconnecting at shutdown: {e}", self.name);
        }
        self.dir
    }

    pub async fn history(&self, table: &str, row_id: &str) -> Vec<ChangeRecord> {
        self.sync
            .history(self.tokens.clone(), &self.session, table, row_id)
            .await
            .unwrap_or_else(|e| {
                panic!(
                    "{}: reading the history of {table}/{row_id}: {e}",
                    self.name
                )
            })
    }

    /// `GET /sync/status` as this device: what the server holds.
    pub async fn server_status(&self) -> AccountStatus {
        let api = Api::new(
            self.api_url.as_str(),
            reqwest::Client::new(),
            self.tokens.clone(),
            self.id.as_str(),
        )
        .expect("an API client");
        api.status()
            .await
            .unwrap_or_else(|e| panic!("{}: GET /sync/status: {e}", self.name))
    }

    pub async fn write<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> T {
        self.db
            .write(f)
            .await
            .unwrap_or_else(|e| panic!("{}: a local write failed: {e}", self.name))
    }

    pub async fn read<T>(
        &self,
        f: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        self.db.read(f).await
    }

    /// One column of one row as text: `None` when the row is not there,
    /// `Some(None)` when the column is NULL.
    pub async fn cell(
        &self,
        table: &str,
        id: &str,
        column: &str,
    ) -> Result<Option<Option<String>>, String> {
        let sql = format!("SELECT CAST({column} AS TEXT) FROM {table} WHERE id = ?1");
        self.read(|c| {
            use rusqlite::OptionalExtension as _;
            c.query_row(&sql, [id], |r| r.get::<_, Option<String>>(0))
                .optional()
                .map_err(|e| e.to_string())
        })
        .await
    }

    pub async fn count(&self, sql: &str) -> Result<i64, String> {
        self.read(|c| {
            c.query_row(sql, [], |r| r.get(0))
                .map_err(|e| e.to_string())
        })
        .await
    }

    /// Changes waiting to upload.
    pub async fn pending(&self) -> Result<i64, String> {
        self.count("SELECT count(*) FROM ps_crud").await
    }

    /// Refused changes not yet dismissed.
    pub async fn rejections(&self) -> Result<i64, String> {
        self.count("SELECT count(*) FROM sync_rejections WHERE dismissed_at IS NULL")
            .await
    }

    /// Row counts of the synced tables, deleted rows included.
    pub async fn table_counts(&self) -> Result<Vec<(&'static str, i64)>, String> {
        let mut counts = Vec::with_capacity(COUNTED.len());
        for table in COUNTED {
            counts.push((
                table,
                self.count(&format!("SELECT count(*) FROM {table}")).await?,
            ));
        }
        Ok(counts)
    }

    /// What a timeout prints about this device.
    pub async fn diagnostics(&self) -> String {
        let counts = match self.table_counts().await {
            Ok(counts) => counts
                .iter()
                .map(|(table, n)| format!("{table}={n}"))
                .collect::<Vec<_>>()
                .join(" "),
            Err(e) => format!("(counts failed: {e})"),
        };
        let pending = self.pending().await.map_or_else(|e| e, |n| n.to_string());
        let rejected = self
            .rejections()
            .await
            .map_or_else(|e| e, |n| n.to_string());
        let ps_state = self
            .count("SELECT count(*) FROM ps_sync_state")
            .await
            .map_or_else(|e| e, |n| n.to_string());
        let online = self.link.is_up();
        format!(
            "  {} ({}, network {}): {counts} | ps_crud={pending} sync_rejections={rejected} ps_sync_state={ps_state}\n    status: {:?}",
            self.name,
            self.id,
            if online { "up" } else { "down" },
            self.sync.latest_status()
        )
    }
}

/// Polls `check` until it holds, for at most [`WAIT`]. On timeout, panics
/// with what every device in `devices` holds and the last error `check` hit.
pub async fn eventually<F, Fut>(what: &str, devices: &[&Device], mut check: F) -> Duration
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<bool, String>>,
{
    let started = Instant::now();
    let mut last_error = None;
    while started.elapsed() < WAIT {
        match check().await {
            Ok(true) => return started.elapsed(),
            Ok(false) => {}
            Err(e) => last_error = Some(e),
        }
        tokio::time::sleep(POLL).await;
    }
    let mut report = format!("timed out after {WAIT:?} waiting for: {what}\n");
    if let Some(e) = last_error {
        report.push_str(&format!("  last error: {e}\n"));
    }
    for device in devices {
        report.push_str(&device.diagnostics().await);
        report.push('\n');
    }
    panic!("{report}");
}

/// Waits until `device` has uploaded everything it queued — every op
/// answered by the API, so the server holds what it accepted.
pub async fn drained(device: &Device, devices: &[&Device]) -> Duration {
    eventually(
        &format!("{} to upload its queue", device.name),
        devices,
        || async { Ok(device.pending().await? == 0) },
    )
    .await
}
