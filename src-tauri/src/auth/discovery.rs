//! The OpenID Connect discovery document.
//!
//! Every endpoint and — this is the part that bites — the signing algorithm
//! are read from here, never hardcoded. A self-hosted Logto seeds a P-384 key
//! and advertises `ES384`. Logto's own Rust example hardcodes `RS256` and
//! fails against it. Verified against Logto 1.43.0 on 2026-09-27.

use serde::Deserialize;

use super::AuthError;

/// The subset of the discovery document knorky uses.
#[derive(Debug, Clone, Deserialize)]
pub struct Discovery {
    /// Also the `iss` claim on every token. Changing Logto's `ENDPOINT` after
    /// the first real user invalidates every token ever issued.
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub jwks_uri: String,
    /// Absent on providers that do not support revocation. Knorky's sign-out
    /// needs it, because it deliberately does not use `end_session_endpoint`
    /// — the post-logout redirect is matched exactly, and our loopback port
    /// floats, so a browser round-trip for sign-out cannot work.
    #[serde(default)]
    pub revocation_endpoint: Option<String>,
    #[serde(default)]
    pub id_token_signing_alg_values_supported: Vec<String>,
    #[serde(default)]
    pub code_challenge_methods_supported: Vec<String>,
}

impl Discovery {
    /// The discovery document's URL for an **issuer**.
    ///
    /// This is the one place the client could have been tied to a single
    /// vendor, and deliberately is not. It appends the path OpenID Connect
    /// Discovery defines and nothing else, so any compliant provider works —
    /// Logto, Keycloak, Authentik, Zitadel, a cloud provider.
    ///
    /// The cost is that the issuer must be given in full. Logto serves its
    /// OIDC provider under `/oidc`, so its issuer is `https://host/oidc`, not
    /// `https://host`. Guessing that suffix for one vendor would be the thing
    /// that makes every other vendor a special case.
    pub fn url_for(issuer: &str) -> String {
        format!(
            "{}/.well-known/openid-configuration",
            issuer.trim_end_matches('/')
        )
    }

    /// The algorithm to verify an id token with, taken from the document.
    ///
    /// Preference order exists only to make the choice deterministic when a
    /// provider advertises several; it is not a hardcoded default. A provider
    /// that advertises nothing we can verify is an error, not a fallback to
    /// RS256.
    pub fn id_token_algorithm(&self) -> Result<jsonwebtoken::Algorithm, AuthError> {
        use jsonwebtoken::Algorithm::*;
        const PREFERRED: [(&str, jsonwebtoken::Algorithm); 6] = [
            ("ES384", ES384),
            ("ES256", ES256),
            ("RS256", RS256),
            ("RS384", RS384),
            ("RS512", RS512),
            ("PS256", PS256),
        ];

        PREFERRED
            .iter()
            .find(|(name, _)| {
                self.id_token_signing_alg_values_supported
                    .iter()
                    .any(|a| a == name)
            })
            .map(|(_, alg)| *alg)
            .ok_or_else(|| {
                AuthError::Provider(format!(
                    "the provider advertises no id token signing algorithm we can verify: {:?}",
                    self.id_token_signing_alg_values_supported
                ))
            })
    }

    /// PKCE without S256 is PKCE in name only. Refuse rather than downgrade.
    pub fn supports_pkce_s256(&self) -> bool {
        // An empty list means the provider did not say. RFC 8414 treats that
        // as "plain only", but every provider we support advertises it, so
        // treating silence as unsupported is the safe reading.
        self.code_challenge_methods_supported
            .iter()
            .any(|m| m == "S256")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Captured verbatim from a running Logto 1.43.0 on 2026-09-27. Trimmed to
    /// the fields we read, plus one we do not, to prove unknown fields are
    /// ignored rather than failing the parse.
    const LOGTO_1_43: &str = r#"{
      "issuer": "http://localhost:3001/oidc",
      "authorization_endpoint": "http://localhost:3001/oidc/auth",
      "token_endpoint": "http://localhost:3001/oidc/token",
      "jwks_uri": "http://localhost:3001/oidc/jwks",
      "revocation_endpoint": "http://localhost:3001/oidc/token/revocation",
      "end_session_endpoint": "http://localhost:3001/oidc/session/end",
      "id_token_signing_alg_values_supported": ["ES384"],
      "code_challenge_methods_supported": ["S256"],
      "subject_types_supported": ["public"]
    }"#;

    fn logto() -> Discovery {
        serde_json::from_str(LOGTO_1_43).expect("the captured document should parse")
    }

    #[test]
    fn parses_a_real_logto_document() {
        let d = logto();
        assert_eq!(d.issuer, "http://localhost:3001/oidc");
        assert_eq!(d.token_endpoint, "http://localhost:3001/oidc/token");
        assert_eq!(
            d.revocation_endpoint.as_deref(),
            Some("http://localhost:3001/oidc/token/revocation")
        );
    }

    /// The whole point of the module. If this regresses to RS256, every
    /// sign-in against a self-hosted Logto fails at id token verification.
    #[test]
    fn picks_es384_for_a_self_hosted_logto() {
        assert_eq!(
            logto().id_token_algorithm().unwrap(),
            jsonwebtoken::Algorithm::ES384
        );
    }

    /// And it is genuinely read from the document, not a differently-spelled
    /// constant: a provider that only offers RS256 gets RS256.
    #[test]
    fn picks_rs256_when_that_is_all_the_provider_offers() {
        let mut d = logto();
        d.id_token_signing_alg_values_supported = vec!["RS256".into()];
        assert_eq!(
            d.id_token_algorithm().unwrap(),
            jsonwebtoken::Algorithm::RS256
        );
    }

    #[test]
    fn a_provider_advertising_nothing_usable_is_an_error_not_a_default() {
        let mut d = logto();
        d.id_token_signing_alg_values_supported = vec!["HS256".into()];
        assert!(d.id_token_algorithm().is_err());

        d.id_token_signing_alg_values_supported.clear();
        assert!(d.id_token_algorithm().is_err());
    }

    #[test]
    fn requires_s256_and_does_not_silently_accept_plain() {
        assert!(logto().supports_pkce_s256());

        let mut d = logto();
        d.code_challenge_methods_supported = vec!["plain".into()];
        assert!(!d.supports_pkce_s256());

        d.code_challenge_methods_supported.clear();
        assert!(!d.supports_pkce_s256());
    }

    #[test]
    fn builds_the_well_known_url_without_doubling_the_slash() {
        assert_eq!(
            Discovery::url_for("https://auth.example.com"),
            "https://auth.example.com/.well-known/openid-configuration"
        );
        assert_eq!(
            Discovery::url_for("https://auth.example.com/"),
            "https://auth.example.com/.well-known/openid-configuration"
        );
    }

    /// No vendor gets a special case. An issuer that lives under a path — as
    /// Logto's does, at `/oidc` — keeps it, and one that does not is left
    /// alone. Appending `/oidc` for Logto would make every other provider a
    /// special case instead.
    #[test]
    fn appends_only_the_standard_path_whatever_the_provider() {
        for (issuer, expected) in [
            // Logto
            (
                "http://localhost:3001/oidc",
                "http://localhost:3001/oidc/.well-known/openid-configuration",
            ),
            // Keycloak
            (
                "https://kc.example.com/realms/app",
                "https://kc.example.com/realms/app/.well-known/openid-configuration",
            ),
            // A provider serving straight from the root
            (
                "https://accounts.example.com",
                "https://accounts.example.com/.well-known/openid-configuration",
            ),
        ] {
            assert_eq!(Discovery::url_for(issuer), expected, "for {issuer}");
        }
    }
}
