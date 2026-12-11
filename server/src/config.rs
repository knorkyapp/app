//! Environment -> `Config`, failing fast with a message naming the missing
//! variable. Read once at startup; nothing here changes while the service
//! runs.

use crate::capabilities::Capabilities;
use crate::logto_admin::LogtoAdminConfig;

/// The `aud` claim minted PowerSync tokens carry when `POWERSYNC_AUDIENCE`
/// is not set; must match `docker/powersync/service.yaml`. Shared with
/// `main.rs`'s `mint-dev-token` so the two ways of minting a token
/// (`Config::from_env` for `serve`, the debug-only CLI helper) can never
/// drift onto different defaults.
pub const DEFAULT_POWERSYNC_AUDIENCE: &str = "powersync";

/// Linear's GraphQL endpoint, unless `LINEAR_API_URL` names a stand-in.
pub const DEFAULT_LINEAR_API_URL: &str = "https://api.linear.app/graphql";
pub const DEFAULT_GITHUB_API_URL: &str = "https://api.github.com";
/// Where the AI chat's requests go (`routes::integrations::ai`).
pub const DEFAULT_ANTHROPIC_API_URL: &str = "https://api.anthropic.com";
pub const DEFAULT_OPENAI_API_URL: &str = "https://api.openai.com";
pub const DEFAULT_GOOGLE_AI_API_URL: &str = "https://generativelanguage.googleapis.com";

/// The AI services' addresses, without a trailing slash.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AiApiUrls {
    pub anthropic: String,
    pub openai: String,
    pub google: String,
}

impl Default for AiApiUrls {
    fn default() -> AiApiUrls {
        AiApiUrls {
            anthropic: DEFAULT_ANTHROPIC_API_URL.to_string(),
            openai: DEFAULT_OPENAI_API_URL.to_string(),
            google: DEFAULT_GOOGLE_AI_API_URL.to_string(),
        }
    }
}

/// Everything the service needs to run, gathered from the environment.
#[derive(Clone)]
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
    /// Web origins a browser may call this API from (`CORS_ALLOWED_ORIGINS`,
    /// comma-separated, e.g. `https://app.example.com`). Empty — the default —
    /// allows none: the desktop app is not a browser page and needs no CORS.
    pub cors_allowed_origins: Vec<String>,
    /// `INTEGRATION_KEY_SECRET`: the base64 of 32 random bytes that seals
    /// the API keys users store for the web app (`sync-api gen-secret`
    /// prints one). Unset, those endpoints answer `503`. Changing it makes
    /// every stored key unreadable: users then enter theirs again.
    pub integration_key_secret: Option<String>,
    /// Where Linear's GraphQL API is; tests point it at a stand-in.
    pub linear_api_url: String,
    /// Where GitHub's REST API is, without a trailing slash; tests point it
    /// at a stand-in.
    pub github_api_url: String,
    /// Where the AI services are; tests point them at a stand-in.
    pub ai_api_urls: AiApiUrls,
    /// `MCP_RESOURCE`: the MCP endpoint's canonical address, e.g.
    /// `https://api.example.com/mcp`. The token audience AI clients must
    /// carry, the `resource` in the protected-resource metadata, and (its
    /// host) the only `Host` `/mcp` accepts. Unset, the MCP endpoint is off.
    pub mcp_resource: Option<String>,
    /// `DEFAULT_CAPABILITIES`: the capabilities document an account has until
    /// one is set for it. Unset or empty, nothing is limited.
    pub default_capabilities: Capabilities,
    /// `CAPABILITIES_CLIENT_ID`: the Logto machine-to-machine app allowed to
    /// set account capabilities. Unset, they cannot be changed.
    pub capabilities_client_id: Option<String>,
    /// `ACCOUNT_UPGRADE_URL`: where a person on limited capabilities can get
    /// more; sent in `GET /account` when set.
    pub account_upgrade_url: Option<String>,
    /// `ACCOUNT_MANAGE_URL`: where a person manages their plan; sent in
    /// `GET /account` when set.
    pub account_manage_url: Option<String>,
    /// `OPENAI_APPS_CHALLENGE`: the token OpenAI's plugin portal asks for to
    /// prove this server's domain, served as plain text at
    /// `/.well-known/openai-apps-challenge` while the MCP endpoint is on.
    /// Unset or empty, that address answers `404`.
    pub openai_apps_challenge: Option<String>,
    /// `LOGTO_ADMIN_CLIENT_ID` and `LOGTO_ADMIN_CLIENT_SECRET`: a Logto
    /// machine-to-machine app with access to Logto's Management API, so that
    /// `DELETE /account` can delete the user from Logto too. Unset, people
    /// cannot delete their account. `LOGTO_ADMIN_ENDPOINT` says where Logto
    /// is (default: `OIDC_FETCH_BASE`, else `OIDC_ISSUER` without `/oidc`);
    /// `LOGTO_ADMIN_RESOURCE` the API's audience (default: a self-hosted
    /// Logto's, `https://default.logto.app/api`).
    pub logto_admin: Option<LogtoAdminConfig>,
}

/// Every field but the two secrets, which show only whether they are set. The
/// capabilities client ID is no secret, but logs do not need it either.
impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let set = |present: bool| if present { "<set>" } else { "<unset>" };
        f.debug_struct("Config")
            .field("database_url", &"<redacted>")
            .field("bind", &self.bind)
            .field("oidc_issuer", &self.oidc_issuer)
            .field("oidc_fetch_base", &self.oidc_fetch_base)
            .field("api_resource", &self.api_resource)
            .field("signing_key_pem", &set(!self.signing_key_pem.is_empty()))
            .field("powersync_public_url", &self.powersync_public_url)
            .field("powersync_audience", &self.powersync_audience)
            .field("trust_proxy_header", &self.trust_proxy_header)
            .field("cors_allowed_origins", &self.cors_allowed_origins)
            .field(
                "integration_key_secret",
                &set(self.integration_key_secret.is_some()),
            )
            .field("linear_api_url", &self.linear_api_url)
            .field("github_api_url", &self.github_api_url)
            .field("ai_api_urls", &self.ai_api_urls)
            .field("mcp_resource", &self.mcp_resource)
            .field("default_capabilities", &self.default_capabilities)
            .field(
                "capabilities_client_id",
                &set(self.capabilities_client_id.is_some()),
            )
            .field("account_upgrade_url", &self.account_upgrade_url)
            .field("account_manage_url", &self.account_manage_url)
            .field(
                "openai_apps_challenge",
                &set(self.openai_apps_challenge.is_some()),
            )
            .field("logto_admin", &self.logto_admin)
            .finish()
    }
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

        let config = Config {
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
            cors_allowed_origins: parse_origins(get("CORS_ALLOWED_ORIGINS"))?,
            // empty counts as unset: docker compose passes `${VAR:-}` as ""
            integration_key_secret: get("INTEGRATION_KEY_SECRET").filter(|v| !v.trim().is_empty()),
            linear_api_url: get("LINEAR_API_URL").unwrap_or_else(|| DEFAULT_LINEAR_API_URL.to_string()),
            github_api_url: get("GITHUB_API_URL")
                .map(|url| url.trim_end_matches('/').to_string())
                .unwrap_or_else(|| DEFAULT_GITHUB_API_URL.to_string()),
            ai_api_urls: AiApiUrls::default(),
            mcp_resource: parse_mcp_resource(get("MCP_RESOURCE"))?,
            default_capabilities: parse_default_capabilities(get("DEFAULT_CAPABILITIES"))?,
            capabilities_client_id: non_empty(get("CAPABILITIES_CLIENT_ID")),
            account_upgrade_url: parse_http_url("ACCOUNT_UPGRADE_URL", get("ACCOUNT_UPGRADE_URL"))?,
            account_manage_url: parse_http_url("ACCOUNT_MANAGE_URL", get("ACCOUNT_MANAGE_URL"))?,
            openai_apps_challenge: non_empty(get("OPENAI_APPS_CHALLENGE")),
            logto_admin: None,
        };
        let config = Config {
            logto_admin: parse_logto_admin(&get, &config)?,
            ..config
        };
        // Each audience admits its own tokens only: were the two equal, a
        // sync token would pass the MCP gate and an MCP token the sync routes.
        if config.mcp_resource.as_deref() == Some(config.api_resource.as_str()) {
            return Err(format!(
                "MCP_RESOURCE must differ from API_RESOURCE: tokens for AI assistants and for the apps need separate audiences (both are {:?})",
                config.api_resource
            ));
        }
        Ok(config)
    }
}

/// `CORS_ALLOWED_ORIGINS`: a comma-separated list of exact origins. Each must
/// be an http(s) origin and nothing more — a path, a trailing slash or a `*`
/// fails fast, because a browser compares the origin as an exact string and
/// a near miss would only show up as a CORS error in someone's console.
fn parse_origins(value: Option<String>) -> Result<Vec<String>, String> {
    let Some(value) = value else {
        return Ok(Vec::new());
    };
    value
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(|origin| {
            let url = reqwest::Url::parse(origin)
                .map_err(|err| format!("CORS_ALLOWED_ORIGINS: {origin:?} is not a URL: {err}"))?;
            let exact = url.origin().ascii_serialization();
            if !matches!(url.scheme(), "http" | "https") || exact != origin {
                return Err(format!(
                    "CORS_ALLOWED_ORIGINS: {origin:?} must be an origin like https://app.example.com, with no path or trailing slash"
                ));
            }
            Ok(exact)
        })
        .collect()
}

/// `MCP_RESOURCE`: empty or unset is off. Otherwise an http(s) URL with a
/// host and no query, fragment or trailing slash, written exactly as the URL
/// parser would write it back: Claude compares the address character for
/// character, so an upper-case host or any other spelling the parser would
/// normalise fails fast here rather than as a refused token later. Its path
/// is exactly `/mcp`: the service is nested at that fixed path, while the
/// metadata route follows the resource's path, so any other path would
/// advertise an address nothing answers on.
fn parse_mcp_resource(value: Option<String>) -> Result<Option<String>, String> {
    let Some(value) = value.filter(|v| !v.trim().is_empty()) else {
        return Ok(None);
    };
    let malformed = || {
        format!(
            "MCP_RESOURCE must be an http(s) URL like https://api.example.com/mcp, with no trailing slash, query or fragment (got {value:?})"
        )
    };
    let url = reqwest::Url::parse(&value).map_err(|_| malformed())?;
    let well_formed = matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.query().is_none()
        && url.fragment().is_none()
        && !value.ends_with('/')
        && url.as_str() == value;
    if !well_formed {
        return Err(malformed());
    }
    if url.path() != "/mcp" {
        return Err(format!(
            "MCP_RESOURCE must end in the path /mcp, where the server answers, like https://api.example.com/mcp (got {value:?})"
        ));
    }
    Ok(Some(value))
}

/// A value, unless it is unset or blank: docker compose passes `${VAR:-}` as
/// an empty string.
/// The Logto Management API settings: both credentials, or neither.
fn parse_logto_admin(
    get: &impl Fn(&str) -> Option<String>,
    config: &Config,
) -> Result<Option<LogtoAdminConfig>, String> {
    let client_id = non_empty(get("LOGTO_ADMIN_CLIENT_ID"));
    let client_secret = non_empty(get("LOGTO_ADMIN_CLIENT_SECRET"));
    let (client_id, client_secret) = match (client_id, client_secret) {
        (None, None) => return Ok(None),
        (Some(id), Some(secret)) => (id, secret),
        _ => {
            return Err(
                "LOGTO_ADMIN_CLIENT_ID and LOGTO_ADMIN_CLIENT_SECRET must be set together"
                    .to_string(),
            )
        }
    };
    let endpoint = match parse_http_url("LOGTO_ADMIN_ENDPOINT", get("LOGTO_ADMIN_ENDPOINT"))? {
        Some(endpoint) => endpoint,
        None => match &config.oidc_fetch_base {
            Some(base) => base.clone(),
            None => config
                .oidc_issuer
                .trim_end_matches('/')
                .trim_end_matches("/oidc")
                .to_string(),
        },
    };
    Ok(Some(LogtoAdminConfig {
        endpoint: endpoint.trim_end_matches('/').to_string(),
        client_id,
        client_secret,
        resource: non_empty(get("LOGTO_ADMIN_RESOURCE"))
            .unwrap_or_else(|| crate::logto_admin::DEFAULT_RESOURCE.to_string()),
    }))
}

fn non_empty(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// `DEFAULT_CAPABILITIES`: a capabilities document as JSON. Unset or blank
/// is unlimited. Anything else must pass `Capabilities::parse`, so a typo
/// stops the deploy rather than quietly limiting (or freeing) every account.
fn parse_default_capabilities(value: Option<String>) -> Result<Capabilities, String> {
    let Some(value) = non_empty(value) else {
        return Ok(Capabilities::unlimited());
    };
    let json: serde_json::Value = serde_json::from_str(&value)
        .map_err(|err| format!("DEFAULT_CAPABILITIES: not valid JSON: {err}"))?;
    Capabilities::parse(&json).map_err(|err| format!("DEFAULT_CAPABILITIES: {err}"))
}

/// A link the service passes on to clients: unset or blank is off,
/// otherwise an http(s) URL with a host, kept as written.
fn parse_http_url(name: &str, value: Option<String>) -> Result<Option<String>, String> {
    let Some(value) = non_empty(value) else {
        return Ok(None);
    };
    let url =
        reqwest::Url::parse(&value).map_err(|err| format!("{name} is not a valid URL: {err}"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err(format!(
            "{name} must be an http(s) URL with a host, e.g. https://example.com/upgrade (got {value:?})"
        ));
    }
    Ok(Some(value))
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
    use crate::capabilities::Capabilities;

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
    fn an_empty_integration_key_secret_counts_as_unset() {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("INTEGRATION_KEY_SECRET", "");

        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();

        assert_eq!(config.integration_key_secret, None);
        assert_eq!(config.linear_api_url, "https://api.linear.app/graphql");
        assert_eq!(config.github_api_url, "https://api.github.com");
    }

    #[test]
    fn debug_output_never_shows_a_secret() {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://user:db-password@example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "signing-secret");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("INTEGRATION_KEY_SECRET", "sealing-secret");

        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();
        let shown = format!("{config:?}");

        for secret in ["db-password", "signing-secret", "sealing-secret"] {
            assert!(!shown.contains(secret), "{secret} in {shown}");
        }
        assert!(
            shown.contains("integration_key_secret: \"<set>\""),
            "{shown}"
        );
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

    fn with_origins(origins: Option<&str>) -> Result<Config, String> {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        if let Some(origins) = origins {
            vars.insert("CORS_ALLOWED_ORIGINS", origins);
        }
        Config::from_source(|name| vars.get(name).map(|v| v.to_string()))
    }

    #[test]
    fn cors_is_off_unless_origins_are_named() {
        assert!(with_origins(None).unwrap().cors_allowed_origins.is_empty());
        assert!(with_origins(Some(" "))
            .unwrap()
            .cors_allowed_origins
            .is_empty());
    }

    #[test]
    fn cors_origins_are_read_as_a_comma_separated_list() {
        let config = with_origins(Some("https://app.example.com, http://localhost:1420")).unwrap();
        assert_eq!(
            config.cors_allowed_origins,
            vec!["https://app.example.com", "http://localhost:1420"]
        );
    }

    #[test]
    fn a_cors_origin_with_a_path_slash_or_wildcard_fails_fast() {
        for bad in [
            "https://app.example.com/",
            "https://app.example.com/app",
            "*",
            "app.example.com",
            "ftp://app.example.com",
        ] {
            let err = with_origins(Some(bad)).unwrap_err();
            assert!(err.starts_with("CORS_ALLOWED_ORIGINS"), "{bad}: {err}");
        }
    }

    fn with_mcp_resource(value: Option<&str>) -> Result<Config, String> {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        if let Some(value) = value {
            vars.insert("MCP_RESOURCE", value);
        }
        Config::from_source(|name| vars.get(name).map(|v| v.to_string()))
    }

    #[test]
    fn mcp_is_off_unless_its_resource_is_named() {
        assert_eq!(with_mcp_resource(None).unwrap().mcp_resource, None);
        assert_eq!(with_mcp_resource(Some(" ")).unwrap().mcp_resource, None);
    }

    #[test]
    fn an_mcp_resource_is_kept_exactly() {
        let config = with_mcp_resource(Some("https://api.example.test/mcp")).unwrap();
        assert_eq!(
            config.mcp_resource.as_deref(),
            Some("https://api.example.test/mcp")
        );
    }

    #[test]
    fn a_malformed_mcp_resource_fails_fast_naming_the_variable() {
        for bad in [
            "api.example.test/mcp",
            "ftp://api.example.test/mcp",
            "https://api.example.test/mcp/",
            "https://api.example.test/mcp?x=1",
            "https://api.example.test/mcp#x",
            "https://API.example.test/mcp",
        ] {
            let err = with_mcp_resource(Some(bad)).unwrap_err();
            assert!(err.starts_with("MCP_RESOURCE"), "{bad}: {err}");
        }
    }

    #[test]
    fn an_mcp_resource_must_end_in_exactly_mcp() {
        // The service is nested at the fixed `/mcp`, while the metadata route
        // follows the resource's path: any other path would advertise an
        // address nothing answers on.
        for bad in [
            "https://api.example.test/ai/mcp",
            "https://api.example.test/mcp2",
            "https://api.example.test/api",
            "https://api.example.test/MCP",
        ] {
            let err = with_mcp_resource(Some(bad)).unwrap_err();
            assert!(err.starts_with("MCP_RESOURCE"), "{bad}: {err}");
            assert!(err.contains("/mcp"), "{bad}: {err}");
        }
    }

    #[test]
    fn an_mcp_resource_equal_to_the_api_resource_fails_fast() {
        // One audience for both would let a sync token through the MCP gate
        // and an MCP token through the sync routes.
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://api.example.test/mcp");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars.insert("MCP_RESOURCE", "https://api.example.test/mcp");

        let err = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap_err();

        assert!(
            err.starts_with("MCP_RESOURCE must differ from API_RESOURCE"),
            "{err}"
        );
    }

    fn with_vars(extra: &[(&str, &str)]) -> Result<Config, String> {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        for (name, value) in extra {
            vars.insert(name, value);
        }
        Config::from_source(|name| vars.get(name).map(|v| v.to_string()))
    }

    #[test]
    fn capabilities_default_to_unlimited() {
        let config = with_vars(&[]).unwrap();

        assert_eq!(config.default_capabilities, Capabilities::unlimited());
        assert_eq!(config.capabilities_client_id, None);
        assert_eq!(config.account_upgrade_url, None);
        assert_eq!(config.account_manage_url, None);
        assert_eq!(config.openai_apps_challenge, None);
    }

    #[test]
    fn the_openai_challenge_is_trimmed_and_empty_is_unset() {
        let config = with_vars(&[("OPENAI_APPS_CHALLENGE", " abc123 ")]).unwrap();
        assert_eq!(config.openai_apps_challenge.as_deref(), Some("abc123"));
        let config = with_vars(&[("OPENAI_APPS_CHALLENGE", " ")]).unwrap();
        assert_eq!(config.openai_apps_challenge, None);
    }

    #[test]
    fn empty_capability_settings_count_as_unset() {
        let config = with_vars(&[
            ("DEFAULT_CAPABILITIES", " "),
            ("CAPABILITIES_CLIENT_ID", ""),
            ("ACCOUNT_UPGRADE_URL", ""),
            ("ACCOUNT_MANAGE_URL", " "),
        ])
        .unwrap();

        assert_eq!(config.default_capabilities, Capabilities::unlimited());
        assert_eq!(config.capabilities_client_id, None);
        assert_eq!(config.account_upgrade_url, None);
        assert_eq!(config.account_manage_url, None);
    }

    #[test]
    fn default_capabilities_are_parsed() {
        let config = with_vars(&[(
            "DEFAULT_CAPABILITIES",
            r#"{"version":1,"label":"Free","limits":{"workspaces":1,"clients":1,"projects":1,"tasks":null},"features":[]}"#,
        )])
        .unwrap();

        let caps = config.default_capabilities;
        assert_eq!(caps.label.as_deref(), Some("Free"));
        assert_eq!(caps.limits.workspaces, Some(1));
        assert_eq!(caps.limits.clients, Some(1));
        assert_eq!(caps.limits.projects, Some(1));
        assert_eq!(caps.limits.tasks, None);
        assert!(caps.features.is_empty());
    }

    #[test]
    fn bad_default_capabilities_fail_fast() {
        for bad in [r#"{"version":2}"#, "not json"] {
            let err = with_vars(&[("DEFAULT_CAPABILITIES", bad)]).unwrap_err();
            assert!(err.starts_with("DEFAULT_CAPABILITIES:"), "{bad}: {err}");
        }
    }

    #[test]
    fn the_capabilities_client_id_is_kept() {
        let config = with_vars(&[("CAPABILITIES_CLIENT_ID", "capabilities-writer")]).unwrap();

        assert_eq!(
            config.capabilities_client_id.as_deref(),
            Some("capabilities-writer")
        );
    }

    #[test]
    fn account_urls_must_be_http() {
        for (name, bad) in [
            ("ACCOUNT_UPGRADE_URL", "ftp://x"),
            ("ACCOUNT_MANAGE_URL", "not a url"),
            ("ACCOUNT_MANAGE_URL", "example.com/manage"),
        ] {
            let err = with_vars(&[(name, bad)]).unwrap_err();
            assert!(err.starts_with(name), "{name}={bad}: {err}");
        }

        let config = with_vars(&[
            ("ACCOUNT_UPGRADE_URL", "https://example.com/upgrade"),
            ("ACCOUNT_MANAGE_URL", "https://example.com/manage?x=1"),
        ])
        .unwrap();
        assert_eq!(
            config.account_upgrade_url.as_deref(),
            Some("https://example.com/upgrade")
        );
        assert_eq!(
            config.account_manage_url.as_deref(),
            Some("https://example.com/manage?x=1")
        );
    }

    #[test]
    fn debug_output_shows_only_whether_a_capabilities_client_is_set() {
        let config = with_vars(&[("CAPABILITIES_CLIENT_ID", "capabilities-writer")]).unwrap();
        let shown = format!("{config:?}");

        assert!(!shown.contains("capabilities-writer"), "{shown}");
        assert!(
            shown.contains("capabilities_client_id: \"<set>\""),
            "{shown}"
        );
        assert!(format!("{:?}", with_vars(&[]).unwrap())
            .contains("capabilities_client_id: \"<unset>\""));
    }

    fn base_vars() -> HashMap<&'static str, &'static str> {
        let mut vars: HashMap<&str, &str> = HashMap::new();
        vars.insert("DATABASE_URL", "postgres://example/db");
        vars.insert("OIDC_ISSUER", "https://auth.example.test/oidc");
        vars.insert("API_RESOURCE", "https://example.test");
        vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
        vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
        vars
    }

    #[test]
    fn without_logto_admin_credentials_account_deletion_is_off() {
        let vars = base_vars();
        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();
        assert_eq!(config.logto_admin, None);
    }

    #[test]
    fn one_logto_admin_credential_alone_fails_fast() {
        let mut vars = base_vars();
        vars.insert("LOGTO_ADMIN_CLIENT_ID", "m2m");
        let err = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap_err();
        assert!(err.contains("LOGTO_ADMIN_CLIENT_SECRET"), "{err}");
    }

    #[test]
    fn logto_admin_defaults_to_the_issuer_without_oidc() {
        let mut vars = base_vars();
        vars.insert("LOGTO_ADMIN_CLIENT_ID", "m2m");
        vars.insert("LOGTO_ADMIN_CLIENT_SECRET", "secret");
        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();
        let admin = config.logto_admin.expect("account deletion is on");
        assert_eq!(admin.endpoint, "https://auth.example.test");
        assert_eq!(admin.resource, "https://default.logto.app/api");
    }

    #[test]
    fn logto_admin_prefers_its_own_endpoint_then_the_fetch_base() {
        let mut vars = base_vars();
        vars.insert("LOGTO_ADMIN_CLIENT_ID", "m2m");
        vars.insert("LOGTO_ADMIN_CLIENT_SECRET", "secret");
        vars.insert("OIDC_FETCH_BASE", "http://logto:3001");
        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();
        assert_eq!(config.logto_admin.unwrap().endpoint, "http://logto:3001");

        vars.insert("LOGTO_ADMIN_ENDPOINT", "http://logto-admin:3001/");
        let config = Config::from_source(|name| vars.get(name).map(|v| v.to_string())).unwrap();
        assert_eq!(
            config.logto_admin.unwrap().endpoint,
            "http://logto-admin:3001"
        );
    }
}
