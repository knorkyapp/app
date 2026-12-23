//! The operations the MCP tools (and the REST API) run on a user's data:
//! reads, the timer, break, task, entry, note and working-day writes, a coding
//! agent's work reports, and the banker. Knows nothing of MCP or REST; both
//! call it.

pub mod access;
pub mod agent_work;
pub mod args;
pub mod background;
pub mod banker;
pub mod breaks;
pub mod catalog;
pub mod channel;
pub mod clients;
pub mod clock;
pub mod daylog;
pub mod earnings;
pub mod entries;
pub mod error;
pub mod goals;
pub mod guest;
pub mod leases;
pub mod limits;
pub mod lists;
pub mod notes;
pub mod projects;
pub mod reads;
pub mod tags;
pub mod tasks;
pub mod timers;
pub mod totals;
pub mod workdays;
pub mod writes;

/// The device id the AI's writes and running entries carry. Mirrored in
/// `src/sync/assistant.ts`; `tests/assistant_device_id.rs` keeps them equal.
pub const ASSISTANT_DEVICE_ID: &str = "ai-assistant";

/// The device id the REST API's writes and running entries carry. Mirrored
/// in `src/sync/assistant.ts` like the assistant's.
pub const API_DEVICE_ID: &str = "api";

/// The device id a guest's project link writes as. Mirrored in
/// `src/sync/assistant.ts` like the assistant's.
pub const GUEST_DEVICE_ID: &str = "guest-link";
