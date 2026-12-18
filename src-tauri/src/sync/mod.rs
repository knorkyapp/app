//! Syncing the local database through PowerSync: the schema the local
//! database is opened with, the CRUD triggers that feed the upload queue
//! while signed in, the first-sign-in back-fill for everything written before
//! that, the knorky API client, the connector that uploads the queue through
//! it, and the local record of changes the server refused.

pub mod backfill;
pub mod commands;
pub mod connector;
pub mod controller;
pub mod diagnostics;
pub mod extra_columns;
pub mod http;
mod queue;
pub mod rejections;
pub mod schema;
pub mod status;
pub mod task_numbers;
#[cfg(test)]
pub mod test_support;
pub mod triggers;
pub mod untyped;
