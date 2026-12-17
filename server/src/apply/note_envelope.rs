//! The body of an encrypted note, as the app writes it
//! (`src/notes/crypto/envelope.ts`): a JSON text holding everything but the
//! password. The server cannot open one; it only tells an envelope from
//! readable text.
//!
//! An envelope has exactly one written form, so a body is taken only when
//! writing the parsed envelope again gives the same text. That rules out
//! spaces, another key order, `3.0` for `3`, and an envelope written as a
//! JSON array. The bounds are the app's; both sides run
//! `server/tests/fixtures/note_envelope_cases.json`.

use std::ops::RangeInclusive;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};

const VERSION: u32 = 1;
const KDF: &str = "argon2id";
const CIPHER: &str = "aes-256-gcm";
const MEMORY_KIB: RangeInclusive<u32> = 8192..=262_144;
const PASSES: RangeInclusive<u32> = 1..=10;
const LANES: RangeInclusive<u32> = 1..=4;
const SALT_BYTES: usize = 16;
const NONCE_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

/// The fields in the order they are written, which is part of the format.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    v: u32,
    kdf: Kdf,
    cipher: String,
    nonce: String,
    /// Ciphertext plus the 16-byte tag.
    data: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Kdf {
    name: String,
    #[serde(rename = "memoryKiB")]
    memory_kib: u32,
    passes: u32,
    lanes: u32,
    salt: String,
}

/// Whether `body` is an envelope the app would take.
pub fn is_envelope(body: &str) -> bool {
    let Ok(envelope) = serde_json::from_str::<Envelope>(body) else {
        return false;
    };
    let Envelope {
        v,
        kdf,
        cipher,
        nonce,
        data,
    } = &envelope;
    *v == VERSION
        && cipher == CIPHER
        && kdf.name == KDF
        && MEMORY_KIB.contains(&kdf.memory_kib)
        && PASSES.contains(&kdf.passes)
        && LANES.contains(&kdf.lanes)
        && decoded_len(&kdf.salt) == Some(SALT_BYTES)
        && decoded_len(nonce) == Some(NONCE_BYTES)
        && decoded_len(data).is_some_and(|len| len >= TAG_BYTES)
        && serde_json::to_string(&envelope).is_ok_and(|written| written == body)
}

/// The number of bytes in a canonical base64 text with padding. The standard
/// engine refuses anything else, non-zero padding bits included.
fn decoded_len(text: &str) -> Option<usize> {
    BASE64.decode(text).ok().map(|bytes| bytes.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        body: String,
    }

    #[derive(Deserialize)]
    struct Cases {
        accept: Vec<Case>,
        refuse: Vec<Case>,
    }

    /// The same list as `src/notes/crypto/envelope.test.ts`.
    #[test]
    fn the_server_and_the_app_take_the_same_bodies() {
        let cases: Cases = serde_json::from_str(include_str!(
            "../../tests/fixtures/note_envelope_cases.json"
        ))
        .expect("the shared cases");
        assert!(!cases.accept.is_empty() && !cases.refuse.is_empty());
        let wrong: Vec<&str> = cases
            .accept
            .iter()
            .filter(|case| !is_envelope(&case.body))
            .chain(cases.refuse.iter().filter(|case| is_envelope(&case.body)))
            .map(|case| case.name.as_str())
            .collect();
        assert!(wrong.is_empty(), "judged differently: {wrong:?}");
    }
}
