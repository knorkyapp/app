//! Signing in to a Logto account, for optional sync.
//!
//! An install that never signs in never touches any of this. Nothing here
//! moves data; this module is "sign in, see who you are, sign out".
//!
//! Three things about Logto were verified against a running 1.43.0 on
//! 2026-09-27. They are why the code looks the way it does, and each is noted
//! where it applies:
//!
//! - The loopback **port floats**, so [`loopback`] binds port 0.
//! - The post-logout redirect **does not**, so sign-out revokes the token
//!   rather than opening a browser.
//! - The signing algorithm is **ES384**, so [`discovery`] reads it from the
//!   document instead of assuming RS256.

pub mod access;
pub mod commands;
pub mod discovery;
pub mod flow;
pub mod loopback;
pub mod pkce;
pub mod session;

pub use commands::AuthState;

use serde::Deserialize;

/// Everything that can go wrong signing in, kept distinguishable so the UI can
/// say something true rather than "sign-in failed".
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthError {
    /// The app has not been pointed at a Logto instance yet.
    NotConfigured(String),
    /// The provider said no, or said something we did not expect.
    Provider(String),
    /// The loopback listener could not be set up.
    Loopback(String),
    /// The redirect carried a `state` that was not the one we sent.
    StateMismatch,
    /// Nobody came back before the deadline.
    TimedOut,
    /// The credential store failed.
    Storage(String),
    /// This machine has no credential store at all. Distinguished from
    /// [`Self::Storage`] because the cure is different, and because falling
    /// back to a plaintext file is never acceptable for a refresh token.
    StorageUnavailable(String),
    /// The network call failed.
    Network(String),
    /// Nobody is signed in.
    NotSignedIn,
}

impl std::fmt::Display for AuthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotConfigured(m) => write!(f, "sync is not configured: {m}"),
            Self::Provider(m) => write!(f, "the sign-in server refused: {m}"),
            Self::Loopback(m) => write!(f, "could not listen for the sign-in redirect: {m}"),
            Self::StateMismatch => write!(f, "the sign-in redirect did not match this attempt"),
            Self::TimedOut => write!(f, "the sign-in was not completed in time"),
            Self::Storage(m) => write!(f, "the credential store failed: {m}"),
            Self::StorageUnavailable(m) => {
                write!(f, "this machine has no credential store: {m}")
            }
            Self::Network(m) => write!(f, "could not reach the sign-in server: {m}"),
            Self::NotSignedIn => write!(f, "not signed in"),
        }
    }
}

impl std::error::Error for AuthError {}

/// The id token claims the app reads. Everything else is ignored.
#[derive(Debug, Clone, Deserialize)]
pub struct IdClaims {
    /// Becomes `user_id` on every synced row. The one claim that must exist.
    pub sub: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The messages reach the user, so they have to read as sentences and must
    /// not leak a token. Worth pinning: an error string is the only thing
    /// somebody has to go on when sign-in fails.
    #[test]
    fn every_error_renders_a_readable_sentence() {
        let cases = [
            AuthError::NotConfigured("no endpoint".into()),
            AuthError::Provider("access_denied".into()),
            AuthError::Loopback("address in use".into()),
            AuthError::StateMismatch,
            AuthError::TimedOut,
            AuthError::Storage("locked".into()),
            AuthError::StorageUnavailable("no secret service".into()),
            AuthError::Network("connection refused".into()),
            AuthError::NotSignedIn,
        ];
        for case in cases {
            let rendered = case.to_string();
            assert!(!rendered.is_empty());
            assert!(
                rendered.chars().next().unwrap().is_lowercase() || rendered.starts_with("this"),
                "{rendered}"
            );
        }
    }

    /// "No credential store on this machine" needs a different cure from "the
    /// credential store failed", so the two must not collapse into one.
    #[test]
    fn a_missing_credential_store_is_distinguishable_from_a_broken_one() {
        assert_ne!(
            AuthError::StorageUnavailable("x".into()),
            AuthError::Storage("x".into())
        );
    }

    #[test]
    fn id_claims_need_a_subject_but_tolerate_a_bare_token() {
        let claims: IdClaims = serde_json::from_str(r#"{"sub":"u1"}"#).unwrap();
        assert_eq!(claims.sub, "u1");
        assert_eq!(claims.email, None);

        assert!(serde_json::from_str::<IdClaims>(r#"{"email":"a@b.c"}"#).is_err());
    }

    #[test]
    fn id_claims_ignore_the_many_fields_logto_also_sends() {
        let claims: IdClaims = serde_json::from_str(
            r#"{"sub":"u1","email":"a@b.c","name":"A","aud":"app","iss":"x","at_hash":"y"}"#,
        )
        .unwrap();
        assert_eq!(claims.email.as_deref(), Some("a@b.c"));
        assert_eq!(claims.name.as_deref(), Some("A"));
    }
}
