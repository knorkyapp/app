//! Environment -> `Config`, failing fast with a message naming the missing
//! variable. Read once at startup; nothing here changes while the service
//! runs.

/// The `aud` claim minted PowerSync tokens carry when `POWERSYNC_AUDIENCE`
/// is not set; must match `docker/powersync/service.yaml`. Shared with
/// `main.rs`'s `mint-dev-token` so the two ways of minting a token
/// (`Config::from_env` for `serve`, the debug-only CLI helper) can never
/// drift onto different defaults.
pub const DEFAULT_POWERSYNC_AUDIENCE: &str = "powersync";

/// Everything the service needs to run, gathered from the environment.
#[derive(Debug, Clone)]
pub struct Config {
    /// The Postgres connection the service writes to.
    pub database_url: String,
    /// The address the HTTP server listens on.
    pub bind: String,
    /// The Logto issuer that signs access tokens; compared verbatim against
    /// the token's `iss` claim.
    pub oidc_issuer: String,
    /// Replaces the issuer's origin for *fetching* Logto's discovery document
    /// and JWKS only — `iss` is still checked against `oidc_issuer`. Needed
    /// inside docker compose, where the service reaches Logto by its service
    /// name rather than the hostname the token was issued for.
    pub oidc_fetch_base: Option<String>,
    /// The audience Logto access tokens must carry.
    pub api_resource: String,
    /// A base64-encoded PKCS#8 PEM P-256 private key. Signs the PowerSync
    /// tokens this service mints; `sync-api gen-key` prints a fresh one.
    pub signing_key_pem: String,
    /// The PowerSync endpoint returned to clients in `GET /sync/token`.
    pub powersync_public_url: String,
    /// The `aud` claim minted PowerSync tokens carry; must match
    /// `docker/powersync/service.yaml`.
    pub powersync_audience: String,
    /// Rate-limit by the client address a reverse proxy forwards
    /// (`X-Forwarded-For`, then `X-Real-IP`, then `Forwarded`) instead of the
    /// TCP peer. Only for a deployment behind a proxy that sets those headers
    /// itself -- on Railway every client's peer is the edge proxy, so without
    /// this all of them would share one limit. Anywhere else a client could
    /// forge the header to dodge the limit, so it is off unless
    /// `TRUST_PROXY_HEADER` says otherwise.
    pub trust_proxy_header: bool,
}

impl Config {
    /// Reads every variable from the process environment.
    pub fn from_env() -> Result<Config, String> {
        Self::from_source(|name| std::env::var(name).ok())
    }

    /// The actual construction, parameterized over how a variable is looked
    /// up. Lets the fail-fast unit test below exercise the missing-variable
    /// path without mutating the process environment (`#[test]`s in this
    /// binary run in parallel and share it).
    fn from_source(get: impl Fn(&str) -> Option<String>) -> Result<Config, String> {
        let required = |name: &str, purpose: &str| -> Result<String, String> {
            get(name).ok_or_else(|| format!("{name} is not set: {purpose}"))
        };

        let oidc_fetch_base = match get("OIDC_FETCH_BASE") {
            None => None,
            Some(value) => {
                let url = reqwest::Url::parse(&value)
                    .map_err(|err| format!("OIDC_FETCH_BASE is not a valid URL: {err}"))?;
                // A bare "host:port" (e.g. `logto:3001`, missing the
                // `http://`) parses as an opaque, schemeless URL rather than
                // failing outright — reject it explicitly rather than let it
                // through to fail obscurely the first time something fetches
                // through it.
                if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
                    return Err(format!(
                        "OIDC_FETCH_BASE must be an http(s) URL with a host, e.g. http://logto:3001 (got {value:?})"
                    ));
                }
                Some(value)
            }
        };

        Ok(Config {
            database_url: required("DATABASE_URL", "the Postgres connection the service writes to")?,
            bind: get("BIND").unwrap_or_else(|| "0.0.0.0:8080".to_string()),
            oidc_issuer: required("OIDC_ISSUER", "the Logto issuer that signs access tokens")?,
            oidc_fetch_base,
            api_resource: required("API_RESOURCE", "the audience Logto access tokens must carry")?,
            signing_key_pem: required(
                "SYNC_SIGNING_KEY",
                "the base64-encoded PKCS#8 PEM private key that signs PowerSync tokens; run `sync-api gen-key`",
            )?,
            powersync_public_url: required(
                "POWERSYNC_PUBLIC_URL",
                "the PowerSync endpoint returned to clients",
            )?,
            powersync_audience: get("POWERSYNC_AUDIENCE").unwrap_or_else(|| DEFAULT_POWERSYNC_AUDIENCE.to_string()),
            trust_proxy_header: parse_flag("TRUST_PROXY_HEADER", get("TRUST_PROXY_HEADER"))?,
        })
    }
}

/// An on/off variable: unset is off. Anything but the four spellings below
/// fails fast rather than guessing -- `TRUST_PROXY_HEADER=yes` silently
/// meaning "off" would leave every client sharing one rate limit.
fn parse_flag(name: &str, value: Option<String>) -> Result<bool, String> {
    match value.as_deref().map(str::trim) {
        None | Some("0") | Some("false") => Ok(false),
        Some("1") | Some("true") => Ok(true),
        Some(other) => Err(format!(
            "{name} must be 1, 0, true or false (got {other:?})"
        )),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::Config;

    #[test]
    fn missing_database_url_fails_fast_naming_the_variable() {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");

        let err = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap_err();

        assert_eq!(
            err,
            "DATABASE_URL is not set: the Postgres connection the service writes to"
        );
    }

    #[test]
    fn bind_and_audience_fall_back_to_their_defaults() {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");

        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();

        assert_eq!(config.bind, "0.0.0.0:8080");
        assert_eq!(config.powersync_audience, "powersync");
        assert_eq!(config.oidc_fetch_base, None);
        assert!(!config.trust_proxy_header);
    }

    fn with_trust_proxy_header(value: &str) -> Result<Config, String> {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("TRUST_PROXY_HEADER", value);
        Config::from_source(|name| vars.get(name).map(|v| v.to_string()))
    }

    #[test]
    fn trust_proxy_header_accepts_one_zero_true_and_false() {
        assert!(with_trust_proxy_header("1").unwrap().trust_proxy_header);
        assert!(with_trust_proxy_header("true").unwrap().trust_proxy_header);
        assert!(!with_trust_proxy_header("0").unwrap().trust_proxy_header);
        assert!(!with_trust_proxy_header("false").unwrap().trust_proxy_header);
    }

    #[test]
    fn an_unrecognised_trust_proxy_header_fails_fast_naming_the_variable() {
        let err = with_trust_proxy_header("yes").unwrap_err();

        assert_eq!(
            err,
            "TRUST_PROXY_HEADER must be 1, 0, true or false (got \"yes\")"
        );
    }

    #[test]
    fn a_malformed_oidc_fetch_base_fails_fast_naming_the_variable() {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("OIDC_FETCH_BASE", "not a url");

        let err = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap_err();

        assert!(
            err.starts_with("OIDC_FETCH_BASE is not a valid URL"),
            "expected the error to name OIDC_FETCH_BASE, got: {err}"
        );
    }

    #[test]
    fn an_oidc_fetch_base_missing_its_scheme_fails_fast_naming_the_variable() {
        // A very plausible typo: the real docker-compose value is
        // `http://logto:3001` -- dropping the `http://` still parses as a
        // URL (an opaque, schemeless one), so `Url::parse` alone wouldn't
        // catch it.
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("OIDC_FETCH_BASE", "logto:3001");

        let err = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap_err();

        assert!(
            err.starts_with("OIDC_FETCH_BASE must be an http(s) URL with a host"),
            "expected the error to name OIDC_FETCH_BASE and the requirement, got: {err}"
        );
    }

    #[test]
    fn a_well_formed_oidc_fetch_base_is_kept() {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("OIDC_FETCH_BASE", "http://logto:3001");

        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();

        assert_eq!(
            config.oidc_fetch_base,
            Some("http://logto:3001".to_string())
        );
    }
}
