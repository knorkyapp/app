//! The one connector a database handle has, and connecting it — working
//! around two defects of `powersync` 0.0.7 (read from its vendored source
//! and seen against the real service in the two-device test):
//!
//! 1. **The SDK keeps whatever connector it was given.** A `disconnect()`
//!    only stops the running download iteration; the download actor then
//!    waits its retry delay and starts a new one by itself, with the
//!    `SyncOptions` it retained. It takes new options only while idle — a
//!    `connect()` that arrives while it is running or waiting is ignored. So
//!    a new connector per connection cannot work: after a halt and a start
//!    the download side may keep the old one while the upload side moves on.
//!    Instead a database handle has **one** connector for its lifetime
//!    ([`Connection`]), and what it talks through is swappable: an
//!    [`ApiSlot`]. Every halt empties the slot before disconnecting, so the
//!    SDK's own reconnect is refused locally and reaches nothing; a start
//!    fills it and connects again with the same options. Whatever the SDK
//!    retained *is* the current connector, so a `connect()` it ignores heals
//!    by itself at the actor's next retry.
//! 2. **A change queued while disconnected is not uploaded by `connect()`.**
//!    The upload actor starts watching the queue only once connected, and
//!    otherwise uploads only when the download side has just opened a
//!    stream — which does not happen while fetching credentials fails.
//!    [`nudge_uploads`] touches the queue after connecting, so a waiting
//!    change goes out without another local write.
//!
//! Remove both once the SDK is upgraded past these defects. See "Known SDK
//! workarounds" in docs/sync.md.

use std::sync::{Arc, Mutex, RwLock};

use powersync::error::PowerSyncError;
use powersync::SyncOptions;

use super::connector::SyncConnector;
use super::http::Api;
use crate::db_handle::AppDb;

/// What the connector talks through: the API while sync is on, nothing
/// while it is off.
#[derive(Default)]
pub struct ApiSlot(RwLock<Option<Arc<Api>>>);

impl ApiSlot {
    pub fn set(&self, api: Arc<Api>) {
        *self.0.write().unwrap() = Some(api);
    }

    pub fn clear(&self) {
        *self.0.write().unwrap() = None;
    }

    pub fn is_empty(&self) -> bool {
        self.0.read().unwrap().is_none()
    }

    /// The current API, or the error every connector call returns while
    /// sync is off: nothing is sent, nothing is read from the queue.
    pub fn current(&self) -> Result<Arc<Api>, PowerSyncError> {
        self.0.read().unwrap().clone().ok_or_else(|| {
            PowerSyncError::upload_error(std::io::Error::other("sync is off on this device"))
        })
    }
}

/// Called with the protocol version the API refused (`426`).
pub type Paused = Arc<dyn Fn(u32) + Send + Sync>;

/// The connector of one database handle, and the options it is always
/// connected with. Built on the first start for a handle; rebuilt only when
/// the handle changes (`AppDb::epoch`), which in practice is at launch.
#[derive(Default)]
pub struct Connection {
    slot: Arc<ApiSlot>,
    options: Mutex<Option<(u64, SyncOptions)>>,
}

impl Connection {
    /// Nothing reaches the server until the next [`Self::start`]. Every halt
    /// calls this *before* disconnecting.
    pub fn cut(&self) {
        self.slot.clear();
    }

    pub fn is_cut(&self) -> bool {
        self.slot.is_empty()
    }

    /// Connects through `api`: fills the slot, then disconnects and connects
    /// the SDK with this handle's options — the disconnect puts a download
    /// actor that is waiting to reconnect back to idle, so the connect is
    /// taken up at once; if the SDK ignores it anyway, its own retry uses the
    /// same connector, now with `api`. Then wakes the upload queue. If the
    /// SDK cannot be connected, the slot is cut again.
    ///
    /// `paused` is only used when the options are built.
    pub async fn start(
        &self,
        db: &AppDb,
        api: Arc<Api>,
        paused: impl FnOnce() -> Paused,
    ) -> Result<(), String> {
        let options = self.options_for(db, paused).await?;
        self.slot.set(api);
        let connected = match db.disconnect().await {
            Ok(()) => db.connect(options).await,
            Err(e) => Err(e),
        };
        if let Err(e) = connected {
            // Not started: whatever the SDK retries must reach nothing.
            self.cut();
            return Err(e);
        }
        // Not worth failing the start over: the next local write uploads too.
        if let Err(e) = nudge_uploads(db).await {
            log::warn!("sync: could not wake the upload queue: {e}");
        }
        Ok(())
    }

    /// The database handle's epoch the connector was last built for.
    #[cfg(test)]
    pub fn built_for(&self) -> Option<u64> {
        self.options
            .lock()
            .unwrap()
            .as_ref()
            .map(|(epoch, _)| *epoch)
    }

    async fn options_for(
        &self,
        db: &AppDb,
        paused: impl FnOnce() -> Paused,
    ) -> Result<SyncOptions, String> {
        let epoch = db.epoch();
        if let Some((built_for, options)) = &*self.options.lock().unwrap() {
            if *built_for == epoch {
                return Ok(options.clone());
            }
        }
        let connector = SyncConnector {
            db: db.database().await?,
            slot: self.slot.clone(),
            paused: paused(),
        };
        let options = SyncOptions::new(connector);
        *self.options.lock().unwrap() = Some((epoch, options.clone()));
        Ok(options)
    }
}

/// Wakes the upload actor if anything is queued: a no-op update of the
/// oldest queue entry fires the SDK's `ps_crud` change notification, which
/// is what a connected upload actor waits on. `powersync` 0.0.7 has no
/// public call for this. Nothing in the row changes, and with an empty
/// queue the statement matches nothing.
pub async fn nudge_uploads(db: &AppDb) -> Result<(), String> {
    db.write(|c| {
        c.execute(
            "UPDATE ps_crud SET data = data WHERE id = (SELECT min(id) FROM ps_crud)",
            [],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    })
    .await
}
