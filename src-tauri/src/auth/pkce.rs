//! PKCE — Proof Key for Code Exchange, RFC 7636.
//!
//! A public client cannot keep a secret, so it proves it is the same client
//! that started the flow by sending a random `code_verifier` at the token
//! endpoint, having sent only its SHA-256 hash up front. Without this, anyone
//! who intercepts the authorization code on the loopback redirect can redeem
//! it.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use rand::RngCore as _;
use sha2::{Digest as _, Sha256};

/// A verifier and the challenge derived from it.
pub struct Pkce {
    /// Sent to the token endpoint. Never leaves this machine until then.
    pub verifier: String,
    /// Sent to the authorization endpoint, in the URL the browser opens.
    pub challenge: String,
}

impl Pkce {
    /// The only code challenge method Logto advertises, and the only one worth
    /// using. `plain` offers no protection at all.
    pub const METHOD: &'static str = "S256";

    pub fn generate() -> Self {
        let verifier = random_urlsafe(32);
        let challenge = challenge_for(&verifier);
        Self {
            verifier,
            challenge,
        }
    }
}

/// `BASE64URL(SHA256(ASCII(verifier)))`, unpadded — RFC 7636 §4.2.
fn challenge_for(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

/// `byte_len` bytes of cryptographic randomness, base64url-encoded without
/// padding. 32 bytes gives a 43-character string, which is the minimum RFC
/// 7636 allows for a verifier and plenty for a `state`.
pub fn random_urlsafe(byte_len: usize) -> String {
    let mut bytes = vec![0u8; byte_len];
    rand::rng().fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RFC 7636 Appendix B, verbatim. If this ever fails, the challenge is
    /// being computed wrong and every sign-in will be rejected at the token
    /// endpoint with an error that says nothing useful.
    #[test]
    fn matches_the_rfc_test_vector() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            challenge_for(verifier),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn a_generated_verifier_is_within_the_length_rfc_7636_allows() {
        let pkce = Pkce::generate();
        assert!(
            (43..=128).contains(&pkce.verifier.len()),
            "verifier was {} characters",
            pkce.verifier.len()
        );
    }

    /// RFC 7636 §4.1 restricts the verifier to `[A-Za-z0-9-._~]`. Base64url
    /// without padding stays inside that set; base64url *with* padding would
    /// not, because `=` is outside it.
    #[test]
    fn a_generated_verifier_uses_only_the_allowed_characters() {
        let pkce = Pkce::generate();
        let allowed = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | '~');
        assert!(
            pkce.verifier.chars().all(allowed),
            "verifier had a disallowed character: {}",
            pkce.verifier
        );
    }

    #[test]
    fn the_challenge_matches_the_verifier_it_was_generated_with() {
        let pkce = Pkce::generate();
        assert_eq!(pkce.challenge, challenge_for(&pkce.verifier));
    }

    /// A fixed verifier would let anyone who saw one authorization request
    /// redeem the code from the next one.
    #[test]
    fn two_generated_verifiers_differ() {
        assert_ne!(Pkce::generate().verifier, Pkce::generate().verifier);
    }

    #[test]
    fn random_urlsafe_is_unpadded_and_varies() {
        let a = random_urlsafe(32);
        let b = random_urlsafe(32);
        assert!(!a.contains('='), "padding leaked into {a}");
        assert_ne!(a, b);
    }
}
