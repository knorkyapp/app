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

/// Debug builds only: a named test profile, e.g. `KNORKY_PROFILE=synctest`.
/// Its credential-store entries live under their own service name, so a test
/// instance never signs the developer's own dev app out or reads its secrets.
/// The data folder is moved separately, by overriding the bundle identifier
/// (`tauri dev --config`): see `scripts/sync-pair/`.
pub const PROFILE_ENV: &str = concat!(env!("APP_IDENTITY_SLUG_UPPER"), "_PROFILE");

/// Debug builds only: sign-in writes its browser address to this file instead
/// of opening the system browser, so a test harness can drive the sign-in.
pub const AUTH_URL_FILE_ENV: &str = concat!(env!("APP_IDENTITY_SLUG_UPPER"), "_AUTH_URL_FILE");

/// Debug builds only: makes this build a single instance too, as a release
/// build always is, e.g. `KNORKY_SINGLE_INSTANCE=1`, to try that rule out.
pub const SINGLE_INSTANCE_ENV: &str = concat!(env!("APP_IDENTITY_SLUG_UPPER"), "_SINGLE_INSTANCE");

/// The value of a debug-only variable. Always `None` in a release build, so a
/// variable left in someone's environment can never change a shipped app.
pub fn debug_env(name: &str) -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

/// Whether a second launch hands over to the running app and exits. A debug
/// build leaves this off: it must start next to the installed app, and next
/// to another debug build on a scratch database (`DB_PATH_OVERRIDE_ENV`).
pub fn enforces_single_instance() -> bool {
    single_instance_rule(cfg!(debug_assertions), debug_env(SINGLE_INSTANCE_ENV))
}

fn single_instance_rule(debug_build: bool, switch: Option<String>) -> bool {
    !debug_build || switch.is_some()
}

/// The credential-store service: the bundle identifier, or under a test
/// profile (debug builds only) the identifier plus the profile's name.
pub fn keyring_service() -> String {
    keyring_service_for(debug_env(PROFILE_ENV).as_deref())
}

fn keyring_service_for(profile: Option<&str>) -> String {
    match profile {
        Some(profile) => format!("{APP_IDENTIFIER}.{}", profile.trim()),
        None => APP_IDENTIFIER.to_string(),
    }
}

/// Events the sync controller emits; `src/stores/sync.ts` listens for the
/// same names.
pub const SYNC_STATUS_EVENT: &str = concat!(env!("APP_IDENTITY_SLUG"), "://sync-status");
pub const SYNC_APPLIED_EVENT: &str = concat!(env!("APP_IDENTITY_SLUG"), "://sync-applied");

/// Where the updater looks for a newer version: the `latest.json` of the
/// newest published release in the public releases repo
/// (`releases` in app-identity.json). Drafts are invisible here.
pub const UPDATE_ENDPOINT: &str = concat!(
    "https://github.com/",
    env!("APP_IDENTITY_RELEASES"),
    "/releases/latest/download/latest.json"
);

/// The event `update.rs` emits on every change of the update's state;
/// `src/stores/update.ts` listens for the same name.
pub const UPDATE_STATE_EVENT: &str = concat!(env!("APP_IDENTITY_SLUG"), "://update-state");

#[cfg(test)]
mod tests {
    use super::*;

    fn tauri_conf() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json parses")
    }

    #[test]
    fn the_update_endpoint_is_built_from_the_releases_repo() {
        let identity: serde_json::Value =
            serde_json::from_str(include_str!("../../src/config/app-identity.json"))
                .expect("app-identity.json parses");
        let repo = identity["releases"]
            .as_str()
            .expect("`releases` is a string");
        assert_eq!(
            UPDATE_ENDPOINT,
            format!("https://github.com/{repo}/releases/latest/download/latest.json")
        );
        assert_eq!(UPDATE_STATE_EVENT, format!("{APP_SLUG}://update-state"));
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
        assert_eq!(PROFILE_ENV, format!("{}_PROFILE", APP_SLUG.to_uppercase()));
    }

    #[test]
    fn only_a_release_build_is_a_single_instance_unless_switched_on() {
        assert!(single_instance_rule(false, None));
        assert!(!single_instance_rule(true, None));
        assert!(single_instance_rule(true, Some("1".into())));
    }

    #[test]
    fn a_test_profile_gets_its_own_credential_service() {
        assert_eq!(keyring_service_for(None), APP_IDENTIFIER);
        assert_eq!(
            keyring_service_for(Some("synctest")),
            format!("{APP_IDENTIFIER}.synctest")
        );
    }
}
