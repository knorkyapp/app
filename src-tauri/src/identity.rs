//! The app's name and everything built from it, compiled in by `build.rs`
//! from `src/config/app-identity.json` — the same file the frontend reads
//! (`src/config/app.ts`), so the two sides cannot drift apart.
//!
//! `tauri.conf.json` cannot read either; the tests below fail when its
//! product name, identifier or window title disagree with this module.
//! `scripts/rename-app.mjs` changes the JSON, that file, and the docs.
//!
//! Names that are stored or sent over the wire without needing the brand —
//! sync headers, CRUD trigger names, savepoints — are brand-free instead, so
//! a rename never touches them.

/// The name people read, as a string literal: usable inside `concat!`.
macro_rules! app_name {
    () => {
        env!("APP_IDENTITY_NAME")
    };
}
pub(crate) use app_name;

/// A settings key under the app's prefix, e.g. `setting_key!("dbPath")` is
/// `knorky.dbPath` — the same keys the frontend builds with `settingKey`.
macro_rules! setting_key {
    ($name:literal) => {
        concat!(env!("APP_IDENTITY_SLUG"), ".", $name)
    };
}
pub(crate) use setting_key;

/// The name people read: window title, tray, messages.
pub const APP_NAME: &str = app_name!();

/// The lowercase name inside identifiers. Changing it moves every install to
/// a fresh data folder, credential entry and settings file.
pub const APP_SLUG: &str = env!("APP_IDENTITY_SLUG");

/// The bundle identifier; also names the data folder and the OS credential
/// store entry.
pub const APP_IDENTIFIER: &str = concat!("dev.dantio.", env!("APP_IDENTITY_SLUG"));

/// The database's file name inside the data folder.
pub const DB_FILE_NAME: &str = concat!(env!("APP_IDENTITY_SLUG"), ".db");

/// Debug builds only: points the app at another database, e.g.
/// `KNORKY_DB_PATH`.
pub const DB_PATH_OVERRIDE_ENV: &str = concat!(env!("APP_IDENTITY_SLUG_UPPER"), "_DB_PATH");

/// Events the sync controller emits; `src/stores/sync.ts` listens for the
/// same names.
pub const SYNC_STATUS_EVENT: &str = concat!(env!("APP_IDENTITY_SLUG"), "://sync-status");
pub const SYNC_APPLIED_EVENT: &str = concat!(env!("APP_IDENTITY_SLUG"), "://sync-applied");

#[cfg(test)]
mod tests {
    use super::*;

    fn tauri_conf() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json parses")
    }

    #[test]
    fn tauri_conf_names_the_app_as_app_identity_json_does() {
        let conf = tauri_conf();
        assert_eq!(conf["productName"], APP_NAME, "tauri.conf.json productName");
        assert_eq!(
            conf["identifier"], APP_IDENTIFIER,
            "tauri.conf.json identifier"
        );
        assert_eq!(
            conf["app"]["windows"][0]["title"], APP_NAME,
            "tauri.conf.json window title"
        );
    }

    #[test]
    fn the_constants_are_built_from_the_slug() {
        assert!(APP_SLUG
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
        assert_eq!(APP_IDENTIFIER, format!("dev.dantio.{APP_SLUG}"));
        assert_eq!(DB_FILE_NAME, format!("{APP_SLUG}.db"));
        assert_eq!(
            DB_PATH_OVERRIDE_ENV,
            format!("{}_DB_PATH", APP_SLUG.to_uppercase())
        );
        assert_eq!(setting_key!("dbPath"), format!("{APP_SLUG}.dbPath"));
        assert_eq!(SYNC_STATUS_EVENT, format!("{APP_SLUG}://sync-status"));
    }
}
