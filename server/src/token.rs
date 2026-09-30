//! The PowerSync signing key: parses `SYNC_SIGNING_KEY`, derives its `kid`,
//! and mints and publishes the tokens PowerSync's `service.yaml`
//! (`client_auth.jwks_uri`, `audience: ['powersync']`) verifies.
//!
//! ES256 only, five-minute lifetime, `kid` = the first 16 hex characters of
//! SHA-256 over the public key's SEC1 bytes (the uncompressed point:
//! `0x04 || X || Y`) -- deterministic, so the same key always publishes the
//! same `kid` across restarts.

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use p256::ecdsa::SigningKey as EcdsaSigningKey;
use p256::elliptic_curve::sec1::ToSec1Point;
use p256::pkcs8::{DecodePrivateKey, EncodePrivateKey};
use p256::SecretKey;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// PowerSync tokens live five minutes -- long enough for a sync session,
/// short enough that a leaked token is worthless soon after.
pub const TOKEN_TTL_SECS: u64 = 300;

/// The P-256 private key that signs PowerSync tokens, plus the `kid` derived
/// from its public half. Parsed once at startup from `SYNC_SIGNING_KEY`;
/// minting and publishing the key set never touch the environment again --
/// `encoding_key` is the DER-encoded signing key `mint` hands `jsonwebtoken`,
/// computed once here rather than on every call.
pub struct SigningKey {
    kid: String,
    verifying_key: p256::ecdsa::VerifyingKey,
    encoding_key: EncodingKey,
}

impl std::fmt::Debug for SigningKey {
    /// The private key material is never included -- only the `kid`, which
    /// is already public (it's in every minted token's header).
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SigningKey")
            .field("kid", &self.kid)
            .finish_non_exhaustive()
    }
}

impl SigningKey {
    /// Decodes `encoded` as base64, then as a PKCS#8 PEM P-256 private key --
    /// the format `SYNC_SIGNING_KEY` carries and `sync-api gen-key` prints.
    /// Does all of the key material's one-time work up front -- DER-encoding
    /// it for `jsonwebtoken` included -- so `mint` has nothing left to fail.
    pub fn from_base64_pem(encoded: &str) -> Result<SigningKey, String> {
        let pem_bytes = STANDARD
            .decode(encoded.trim())
            .map_err(|err| format!("not valid base64: {err}"))?;
        let pem =
            String::from_utf8(pem_bytes).map_err(|err| format!("not valid UTF-8 PEM: {err}"))?;
        let secret = SecretKey::from_pkcs8_pem(&pem)
            .map_err(|err| format!("not a PKCS#8 PEM P-256 private key: {err}"))?;

        let kid = kid_for(&secret);
        let signing_key = EcdsaSigningKey::from(&secret);
        let verifying_key = *signing_key.verifying_key();
        let der = signing_key
            .to_pkcs8_der()
            .map_err(|err| format!("encoding the signing key as PKCS#8 DER: {err}"))?;
        let encoding_key = EncodingKey::from_ec_der(der.as_bytes());

        Ok(SigningKey {
            kid,
            verifying_key,
            encoding_key,
        })
    }

    /// The `kid` every minted token's header carries, and the JWKS publishes
    /// it under.
    pub fn kid(&self) -> &str {
        &self.kid
    }

    /// A `TOKEN_TTL_SECS`-lived PowerSync token for `sub`/`audience`, with
    /// `iat` set to `now` (Unix seconds). No key material is parsed or
    /// encoded here -- `from_base64_pem` already did that once.
    pub fn mint(&self, sub: &str, audience: &str, now: u64) -> String {
        #[derive(Serialize)]
        struct Claims<'a> {
            sub: &'a str,
            aud: &'a str,
            iat: u64,
            exp: u64,
        }

        let claims = Claims {
            sub,
            aud: audience,
            iat: now,
            exp: now + TOKEN_TTL_SECS,
        };

        let mut header = Header::new(Algorithm::ES256);
        header.kid = Some(self.kid.clone());

        encode(&header, &claims, &self.encoding_key).expect("signing a PowerSync token")
    }

    /// The public key set this service publishes at
    /// `GET /.well-known/jwks.json` -- exactly the shape PowerSync's
    /// `service.yaml` expects to verify tokens minted by `mint`.
    pub fn jwks(&self) -> Value {
        let point = self.verifying_key.to_sec1_point(false);
        let x = URL_SAFE_NO_PAD.encode(
            point
                .x()
                .expect("an uncompressed point has an x coordinate"),
        );
        let y =
            URL_SAFE_NO_PAD.encode(point.y().expect("an uncompressed point has a y coordinate"));

        json!({
            "keys": [{
                "kty": "EC",
                "crv": "P-256",
                "alg": "ES256",
                "use": "sig",
                "kid": self.kid,
                "x": x,
                "y": y,
            }]
        })
    }
}

/// The first 16 hex characters of SHA-256 over `secret`'s public key's SEC1
/// bytes -- see the module docs for why this shape.
fn kid_for(secret: &SecretKey) -> String {
    let point = secret.public_key().to_sec1_point(false);
    let digest = Sha256::digest(point.as_bytes());
    digest
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use jsonwebtoken::jwk::Jwk;
    use jsonwebtoken::{decode, decode_header, DecodingKey, Validation};
    use serde::Deserialize;

    use super::*;

    /// A well-formed but otherwise unused PKCS#8 P-256 key, base64-encoded --
    /// the same fixture `tests/common/mod.rs` uses.
    const TEST_KEY_B64: &str = "LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tDQpNSUdIQWdFQU1CTUdCeXFHU000OUFnRUdDQ3FHU000OUF3RUhCRzB3YXdJQkFRUWdhRlhjUHAzeUo0K0t4OEVuDQo2R1FkUytuTnR1MVhxRkErQ2k5RUxvYWh2Z2VoUkFOQ0FBVGhydVFDakg1N2oxa3pDUzdPRTNxK2E5UVA3TGYzDQpkaXZpMTBuSFJna0YrWGQyQmZlWlR3TXJjdnhvTTNSSnhtT0ZuNTMzLzUwd05tSTQrRDN1N1U3MQ0KLS0tLS1FTkQgUFJJVkFURSBLRVktLS0tLQ0K";

    #[derive(Deserialize)]
    struct Claims {
        sub: String,
        aud: String,
        iat: u64,
        exp: u64,
    }

    #[test]
    fn a_minted_token_has_an_es256_header_and_the_keys_kid() {
        let key = SigningKey::from_base64_pem(TEST_KEY_B64).unwrap();
        let token = key.mint("user-1", "powersync", 1_700_000_000);

        let header = decode_header(&token).unwrap();
        assert_eq!(header.alg, Algorithm::ES256);
        assert_eq!(header.kid.as_deref(), Some(key.kid()));
    }

    #[test]
    fn a_minted_token_lives_exactly_five_minutes_and_verifies_against_its_own_jwks() {
        let key = SigningKey::from_base64_pem(TEST_KEY_B64).unwrap();
        // A real "now" -- the decode below validates `exp` against the
        // actual clock, so a fixed timestamp in the past would always read
        // back as expired.
        let now = jsonwebtoken::get_current_timestamp();
        let token = key.mint("user-1", "powersync", now);

        let jwk: Jwk = serde_json::from_value(key.jwks()["keys"][0].clone())
            .expect("jwks()'s shape parses as a Jwk");
        let decoding_key = DecodingKey::from_jwk(&jwk).expect("a P-256 sig JWK decodes");

        let mut validation = Validation::new(Algorithm::ES256);
        validation.set_audience(&["powersync"]);
        validation.set_required_spec_claims(&["exp", "aud", "sub"]);

        let data = decode::<Claims>(&token, &decoding_key, &validation)
            .expect("the token verifies against its own jwks");

        assert_eq!(data.claims.sub, "user-1");
        assert_eq!(data.claims.aud, "powersync");
        assert_eq!(data.claims.iat, now);
        assert_eq!(data.claims.exp - data.claims.iat, TOKEN_TTL_SECS);
    }

    #[test]
    fn the_kid_is_sixteen_lowercase_hex_characters() {
        let key = SigningKey::from_base64_pem(TEST_KEY_B64).unwrap();
        assert_eq!(key.kid().len(), 16);
        assert!(
            key.kid()
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()),
            "expected 16 lowercase hex characters, got {:?}",
            key.kid()
        );
    }

    #[test]
    fn the_kid_is_deterministic_for_the_same_key() {
        let a = SigningKey::from_base64_pem(TEST_KEY_B64).unwrap();
        let b = SigningKey::from_base64_pem(TEST_KEY_B64).unwrap();
        assert_eq!(a.kid(), b.kid());
    }

    #[test]
    fn jwks_publishes_a_p256_signing_key_under_the_keys_kid() {
        let key = SigningKey::from_base64_pem(TEST_KEY_B64).unwrap();
        let jwks = key.jwks();
        let jwk = &jwks["keys"][0];

        assert_eq!(jwk["kty"], "EC");
        assert_eq!(jwk["crv"], "P-256");
        assert_eq!(jwk["alg"], "ES256");
        assert_eq!(jwk["use"], "sig");
        assert_eq!(jwk["kid"], key.kid());
    }

    #[test]
    fn invalid_base64_is_rejected() {
        let err = SigningKey::from_base64_pem("not valid base64!!").unwrap_err();
        assert!(
            err.contains("base64"),
            "expected a base64 error, got: {err}"
        );
    }

    #[test]
    fn base64_that_is_not_a_pkcs8_pem_key_is_rejected() {
        let encoded = STANDARD.encode("not a pem key");
        let err = SigningKey::from_base64_pem(&encoded).unwrap_err();
        assert!(
            err.contains("PKCS#8"),
            "expected a PKCS#8 error, got: {err}"
        );
    }
}
