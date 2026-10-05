//! Seals the integration keys users store (`integration_keys`) with
//! AES-256-GCM under `INTEGRATION_KEY_SECRET`.
//!
//! Every seal draws a fresh random nonce, stored beside the ciphertext. The
//! owner's user id and the provider are the associated data: a sealed key
//! moved onto another row does not open.

use aes_gcm::aead::{Aead, Generate, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use zeroize::Zeroizing;

/// The secret's length in bytes: AES-256.
const SECRET_LEN: usize = 32;

/// A sealed value as it is stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sealed {
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
}

/// Why a stored key did not open: the secret changed, or the row was altered.
#[derive(Debug, PartialEq, Eq)]
pub struct OpenError;

pub struct KeySealer {
    cipher: Aes256Gcm,
}

impl std::fmt::Debug for KeySealer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KeySealer(..)") // never the secret
    }
}

impl KeySealer {
    /// From the base64 of 32 random bytes; `sync-api gen-secret` prints one.
    pub fn from_base64(value: &str) -> Result<KeySealer, String> {
        let bytes = Zeroizing::new(
            BASE64
                .decode(value.trim())
                .map_err(|err| format!("not base64: {err}"))?,
        );
        if bytes.len() != SECRET_LEN {
            return Err(format!(
                "must be {SECRET_LEN} bytes, base64-encoded (got {})",
                bytes.len()
            ));
        }
        let cipher = Aes256Gcm::new_from_slice(&bytes).map_err(|err| err.to_string())?;
        Ok(KeySealer { cipher })
    }

    pub fn seal(&self, user_id: &str, provider: &str, plaintext: &str) -> Sealed {
        let nonce = Nonce::generate();
        let ciphertext = self
            .cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: plaintext.as_bytes(),
                    aad: &aad(user_id, provider),
                },
            )
            .expect("AES-GCM encrypts any message this short");
        Sealed {
            nonce: nonce.to_vec(),
            ciphertext,
        }
    }

    /// The key, wiped from memory when dropped.
    pub fn open(
        &self,
        user_id: &str,
        provider: &str,
        sealed: &Sealed,
    ) -> Result<Zeroizing<String>, OpenError> {
        let nonce = Nonce::try_from(sealed.nonce.as_slice()).map_err(|_| OpenError)?;
        let plaintext = self
            .cipher
            .decrypt(
                &nonce,
                Payload {
                    msg: &sealed.ciphertext,
                    aad: &aad(user_id, provider),
                },
            )
            .map_err(|_| OpenError)?;
        String::from_utf8(plaintext)
            .map(Zeroizing::new)
            .map_err(|err| {
                drop(Zeroizing::new(err.into_bytes())); // wiped all the same
                OpenError
            })
    }
}

/// A fresh secret for `INTEGRATION_KEY_SECRET`, base64-encoded.
pub fn generate_secret_base64() -> String {
    BASE64.encode(aes_gcm::Key::<Aes256Gcm>::generate())
}

/// The associated data: the row's owner and provider, unambiguously joined.
fn aad(user_id: &str, provider: &str) -> Vec<u8> {
    format!("{}:{user_id}:{provider}", user_id.len()).into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sealer() -> KeySealer {
        KeySealer::from_base64(&generate_secret_base64()).unwrap()
    }

    #[test]
    fn a_sealed_key_opens_for_its_owner() {
        let s = sealer();
        let sealed = s.seal("user-1", "linear", "lin_api_abc");
        assert_ne!(sealed.ciphertext, b"lin_api_abc");
        assert_eq!(
            s.open("user-1", "linear", &sealed).unwrap().as_str(),
            "lin_api_abc"
        );
    }

    #[test]
    fn a_sealed_key_does_not_open_for_another_user_or_provider() {
        let s = sealer();
        let sealed = s.seal("user-1", "linear", "lin_api_abc");
        assert_eq!(s.open("user-2", "linear", &sealed), Err(OpenError));
        assert_eq!(s.open("user-1", "github", &sealed), Err(OpenError));
    }

    #[test]
    fn a_sealed_key_does_not_open_under_another_secret_or_when_altered() {
        let sealed = sealer().seal("user-1", "linear", "lin_api_abc");
        assert_eq!(sealer().open("user-1", "linear", &sealed), Err(OpenError));

        let s = sealer();
        let mut altered = s.seal("user-1", "linear", "lin_api_abc");
        altered.ciphertext[0] ^= 1;
        assert_eq!(s.open("user-1", "linear", &altered), Err(OpenError));
    }

    #[test]
    fn every_seal_uses_a_fresh_nonce() {
        let s = sealer();
        assert_ne!(
            s.seal("u", "linear", "k").nonce,
            s.seal("u", "linear", "k").nonce
        );
    }

    #[test]
    fn the_secret_must_be_32_bytes_of_base64() {
        assert!(KeySealer::from_base64("not base64!").is_err());
        assert!(KeySealer::from_base64(&BASE64.encode([0u8; 16])).is_err());
        assert!(KeySealer::from_base64(&BASE64.encode([7u8; 32])).is_ok());
    }
}
