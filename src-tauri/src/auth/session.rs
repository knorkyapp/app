//! The signed-in session, and where its refresh token lives.
//!
//! The refresh token goes in the operating system credential store, never in
//! `localStorage` — in a Tauri webview that is an unencrypted file on disk.
//!
//! Logto rotates the refresh token on **every** refresh for a public client.
//! The old one stops working the moment the new one is issued, so the new one
//! is persisted before it is used for anything. A crash in between otherwise
//! signs the user out silently, with a token in hand that the server has
//! already forgotten.

use serde::{Deserialize, Serialize};

use super::{AuthError, IdClaims};

/// One entry holds the whole session. Splitting it across entries would make a
/// half-written session possible.
const KEYRING_ACCOUNT: &str = "sync.session";

/// Who is signed in, and what is needed to stay signed in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    /// The Logto endpoint this session belongs to. Stored so that pointing the
    /// app at a different server cannot silently reuse the old server's token.
    pub endpoint: String,
    pub client_id: String,
    /// The `sub` claim. The server stamps this as `user_id` on every row.
    pub subject: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    pub refresh_token: String,
    /// The OAuth resource indicator this session's access tokens are issued
    /// for. `#[serde(default)]` so a session stored before sync existed still
    /// loads — as `None`, which [`sync_target`] turns into "sign in again".
    ///
    /// Fixed at sign-in and never updated in place: a self-hoster who moves
    /// their API to a new address needs a new sign-in, not a settings change,
    /// or a token issued for the old address would be sent to the new one.
    #[serde(default)]
    pub resource: Option<String>,
    /// Where the data server lives. Same reasoning, same default, and same
    /// "fixed at sign-in" rule as [`Self::resource`].
    #[serde(default)]
    pub api_url: Option<String>,
}

/// What the frontend is allowed to see. The refresh token is not in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub endpoint: String,
    pub subject: String,
    pub email: Option<String>,
    pub name: Option<String>,
}

impl Session {
    pub fn view(&self) -> SessionView {
        SessionView {
            endpoint: self.endpoint.clone(),
            subject: self.subject.clone(),
            email: self.email.clone(),
            name: self.name.clone(),
        }
    }

    /// Replaces the refresh token, keeping everything else. Used on every
    /// refresh, because Logto rotates it.
    pub fn with_refresh_token(&self, refresh_token: impl Into<String>) -> Self {
        Self {
            refresh_token: refresh_token.into(),
            ..self.clone()
        }
    }

    /// Takes the name and email from a refreshed id token, so a change made
    /// on the profile page shows without signing in again. `None` when the
    /// token is for another subject: the provider must never switch accounts
    /// under a session, so its claims are not adopted.
    pub fn with_identity(&self, claims: &IdClaims) -> Option<Self> {
        if claims.sub != self.subject {
            return None;
        }
        Some(Self {
            email: claims.email.clone(),
            name: claims.name.clone(),
            ..self.clone()
        })
    }
}

/// Where this session's data lives: its API address and the OAuth resource
/// its access tokens are issued for.
///
/// `NotConfigured` when either is missing — which is exactly a session stored
/// before sync existed, or one from a build that never set them. The cure is
/// the same either way: sign in again, so the missing fields get filled in.
pub fn sync_target(session: &Session) -> Result<(String, String), AuthError> {
    match (&session.api_url, &session.resource) {
        (Some(api_url), Some(resource)) => Ok((api_url.clone(), resource.clone())),
        _ => Err(AuthError::NotConfigured(
            "sign in again to enable sync".into(),
        )),
    }
}

/// Where a session is kept. A trait so the rotate-then-use ordering can be
/// tested without touching the machine's real credential store.
pub trait SessionStore: Send + Sync {
    fn load(&self) -> Result<Option<Session>, AuthError>;
    fn save(&self, session: &Session) -> Result<(), AuthError>;
    fn clear(&self) -> Result<(), AuthError>;
}

/// The real one: the OS credential store, via the `keyring` crate.
pub struct KeyringStore;

impl SessionStore for KeyringStore {
    fn load(&self) -> Result<Option<Session>, AuthError> {
        let entry = entry()?;
        match entry.get_password() {
            Ok(json) => serde_json::from_str(&json).map(Some).map_err(|e| {
                // A session we cannot read is not a session. Say so plainly
                // rather than pretending nobody is signed in.
                AuthError::Storage(format!("the stored session could not be read: {e}"))
            }),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(map_keyring_err(e)),
        }
    }

    fn save(&self, session: &Session) -> Result<(), AuthError> {
        let json = serde_json::to_string(session)
            .map_err(|e| AuthError::Storage(format!("the session could not be encoded: {e}")))?;
        entry()?.set_password(&json).map_err(map_keyring_err)
    }

    fn clear(&self) -> Result<(), AuthError> {
        match entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(map_keyring_err(e)),
        }
    }
}

fn entry() -> Result<keyring::Entry, AuthError> {
    // Same service name the integration secrets use, so one application owns
    // one credential-store entry family.
    keyring::Entry::new(&crate::identity::keyring_service(), KEYRING_ACCOUNT)
        .map_err(map_keyring_err)
}

fn map_keyring_err(e: keyring::Error) -> AuthError {
    match e {
        // Distinguished so the UI can say "this machine has no credential
        // store" rather than a generic failure. Falling back to a plaintext
        // file is not an option for a refresh token.
        keyring::Error::NoStorageAccess(inner) => AuthError::StorageUnavailable(inner.to_string()),
        other => AuthError::Storage(other.to_string()),
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use std::sync::Mutex;

    /// An in-memory store that also records every write, so a test can assert
    /// on the *order* of persistence, not just the final value.
    #[derive(Default)]
    pub struct FakeStore {
        state: Mutex<Option<Session>>,
        pub writes: Mutex<Vec<String>>,
        pub fail_next_save: Mutex<bool>,
        /// How many times the session was read.
        pub loads: std::sync::atomic::AtomicUsize,
    }

    impl FakeStore {
        pub fn with(session: Session) -> Self {
            let store = Self::default();
            *store.state.lock().unwrap() = Some(session);
            store
        }

        pub fn written_tokens(&self) -> Vec<String> {
            self.writes.lock().unwrap().clone()
        }

        pub fn current(&self) -> Option<Session> {
            self.state.lock().unwrap().clone()
        }
    }

    impl SessionStore for FakeStore {
        fn load(&self) -> Result<Option<Session>, AuthError> {
            self.loads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(self.state.lock().unwrap().clone())
        }

        fn save(&self, session: &Session) -> Result<(), AuthError> {
            if std::mem::take(&mut *self.fail_next_save.lock().unwrap()) {
                return Err(AuthError::Storage("persist failed".into()));
            }
            self.writes
                .lock()
                .unwrap()
                .push(session.refresh_token.clone());
            *self.state.lock().unwrap() = Some(session.clone());
            Ok(())
        }

        fn clear(&self) -> Result<(), AuthError> {
            *self.state.lock().unwrap() = None;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::FakeStore;
    use super::*;

    pub(crate) fn sample() -> Session {
        Session {
            endpoint: "http://localhost:3001".into(),
            client_id: "app-1".into(),
            subject: "user-1".into(),
            email: Some("a@example.com".into()),
            name: Some("A".into()),
            refresh_token: "refresh-1".into(),
            resource: Some("https://api.example.com".into()),
            api_url: Some("https://api.example.com".into()),
        }
    }

    /// The refresh token must never reach the frontend: a Tauri webview can be
    /// opened by devtools, and anything the frontend holds can leak into a log.
    #[test]
    fn the_view_does_not_carry_the_refresh_token() {
        let json = serde_json::to_string(&sample().view()).unwrap();
        assert!(!json.contains("refresh-1"), "{json}");
        assert!(!json.contains("refreshToken"), "{json}");
        assert!(json.contains("user-1"), "{json}");
    }

    #[test]
    fn rotating_the_token_keeps_the_rest_of_the_session() {
        let rotated = sample().with_refresh_token("refresh-2");
        assert_eq!(rotated.refresh_token, "refresh-2");
        assert_eq!(rotated.subject, "user-1");
        assert_eq!(rotated.email.as_deref(), Some("a@example.com"));
        assert_eq!(rotated.endpoint, "http://localhost:3001");
    }

    fn claims(sub: &str, email: Option<&str>, name: Option<&str>) -> IdClaims {
        IdClaims {
            sub: sub.into(),
            email: email.map(Into::into),
            name: name.map(Into::into),
        }
    }

    #[test]
    fn a_refreshed_identity_replaces_the_name_and_email() {
        let updated = sample()
            .with_identity(&claims("user-1", Some("b@example.com"), Some("B")))
            .unwrap();
        assert_eq!(updated.email.as_deref(), Some("b@example.com"));
        assert_eq!(updated.name.as_deref(), Some("B"));
        assert_eq!(updated.refresh_token, "refresh-1");
    }

    #[test]
    fn a_name_removed_on_the_server_is_removed_here() {
        let updated = sample()
            .with_identity(&claims("user-1", Some("a@example.com"), None))
            .unwrap();
        assert_eq!(updated.name, None);
    }

    #[test]
    fn an_identity_for_another_subject_is_not_adopted() {
        assert_eq!(
            sample().with_identity(&claims("user-2", Some("b@example.com"), Some("B"))),
            None
        );
    }

    #[test]
    fn a_session_survives_a_round_trip_through_the_store() {
        let store = FakeStore::default();
        store.save(&sample()).unwrap();
        assert_eq!(store.load().unwrap(), Some(sample()));
        store.clear().unwrap();
        assert_eq!(store.load().unwrap(), None);
    }

    /// A session written by a newer version, carrying fields this one does not
    /// know, must still load — the same rule the saved-view queries follow.
    #[test]
    fn unknown_fields_in_a_stored_session_are_ignored() {
        let json = r#"{
          "endpoint":"http://localhost:3001","client_id":"app-1","subject":"user-1",
          "refresh_token":"r","organization_id":"from-a-newer-version"
        }"#;
        let session: Session = serde_json::from_str(json).unwrap();
        assert_eq!(session.subject, "user-1");
        assert_eq!(session.email, None);
    }

    /// A session written before sync existed carries no `resource`/`api_url` at
    /// all. It must still deserialise — the alternative is treating every such
    /// signed-in user as if their session were corrupt.
    #[test]
    fn a_session_stored_before_sync_existed_still_deserialises() {
        let json = r#"{
          "endpoint":"http://localhost:3001","client_id":"app-1","subject":"user-1",
          "refresh_token":"r"
        }"#;
        let session: Session = serde_json::from_str(json).unwrap();
        assert_eq!(session.subject, "user-1");
        assert_eq!(session.resource, None);
        assert_eq!(session.api_url, None);
    }

    /// Such a session cannot sync — there is nowhere to send data to, and no
    /// resource to ask a token for — so it is refused with a plain instruction
    /// rather than a confusing failure deeper in the connector.
    #[test]
    fn sync_target_refuses_a_session_missing_either_field() {
        let missing_both = sample_without_sync_fields();
        let err = sync_target(&missing_both).unwrap_err();
        match err {
            AuthError::NotConfigured(m) => assert!(m.contains("sign in again"), "{m}"),
            other => panic!("expected NotConfigured, got {other:?}"),
        }

        let missing_resource = Session {
            resource: None,
            ..sample()
        };
        assert!(sync_target(&missing_resource).is_err());

        let missing_api_url = Session {
            api_url: None,
            ..sample()
        };
        assert!(sync_target(&missing_api_url).is_err());
    }

    #[test]
    fn sync_target_reports_both_addresses_when_present() {
        let (api_url, resource) = sync_target(&sample()).unwrap();
        assert_eq!(api_url, "https://api.example.com");
        assert_eq!(resource, "https://api.example.com");
    }

    fn sample_without_sync_fields() -> Session {
        Session {
            resource: None,
            api_url: None,
            ..sample()
        }
    }
}
