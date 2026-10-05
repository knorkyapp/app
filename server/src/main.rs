//! CLI: `sync-api` (or `sync-api serve`) runs the service; `sync-api
//! gen-key` prints a fresh PowerSync signing key and exits; `sync-api
//! gen-secret` prints a fresh `INTEGRATION_KEY_SECRET`; `sync-api
//! healthcheck` is what `docker-compose.yml`'s `api.healthcheck` runs
//! in-container. Debug builds only also have `sync-api mint-dev-token
//! <sub>`, for exercising PowerSync's `/sync/stream` without a real Logto
//! sign-in -- see its own docs below. Everything else lives in the library.

use std::process::ExitCode;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use p256::elliptic_curve::Generate;
use p256::pkcs8::EncodePrivateKey;
use p256::SecretKey;

#[cfg(debug_assertions)]
use sync_api::config::DEFAULT_POWERSYNC_AUDIENCE;
use sync_api::Config;

/// Where `healthcheck` (this binary's own subcommand, run in-container by
/// `docker-compose.yml`'s `api.healthcheck`) looks for `/health`. Always
/// loopback and always 8080 regardless of `BIND`'s host part -- a container
/// healthcheck runs in the same network namespace as the process it's
/// checking, and every deployment this ships for (the Dockerfile's `EXPOSE
/// 8080`, compose's `BIND: 0.0.0.0:8080`) binds that port.
const HEALTHCHECK_URL: &str = "http://127.0.0.1:8080/health";
const HEALTHCHECK_TIMEOUT: Duration = Duration::from_secs(2);

#[tokio::main]
async fn main() -> ExitCode {
    let command = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "serve".to_string());

    match command.as_str() {
        "serve" => {
            tracing_subscriber::fmt::init();
            match run_serve().await {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("{err}");
                    ExitCode::FAILURE
                }
            }
        }
        "gen-key" => match generate_signing_key_base64_pem() {
            Ok(pem) => {
                println!("{pem}");
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("{err}");
                ExitCode::FAILURE
            }
        },
        "gen-secret" => {
            println!("{}", sync_api::sealed::generate_secret_base64());
            ExitCode::SUCCESS
        }
        "healthcheck" => {
            if run_healthcheck().await {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        #[cfg(debug_assertions)]
        "mint-dev-token" => match mint_dev_token(std::env::args().nth(2)) {
            Ok(token) => {
                println!("{token}");
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("{err}");
                ExitCode::FAILURE
            }
        },
        other => {
            eprintln!("unknown command `{other}`; expected `serve`, `gen-key`, `gen-secret`, or `healthcheck`");
            ExitCode::FAILURE
        }
    }
}

/// `docker-compose.yml`'s `api.healthcheck` runs `sync-api healthcheck`
/// rather than shelling out to `curl` -- the runtime image is
/// `debian:bookworm-slim` and deliberately carries nothing beyond
/// `ca-certificates`, so there is no `curl`/`wget` to call, and this reuses
/// `reqwest`, already a dependency, instead of adding one. Exit 0 only on a
/// 200 from `/health`; connection refused, a timeout, and any non-2xx status
/// all count as unhealthy.
///
/// `/health` itself only starts answering once migrations have run: `serve`
/// runs them in `build_state`, before it ever binds the listener (see
/// `lib.rs`), so a `service_healthy` on `api` is also proof the `powersync`
/// publication (`migrations/0003_publication.sql`) already exists --
/// exactly what `powersync`'s own `depends_on: api: condition:
/// service_healthy` needs to be true before it starts replicating.
async fn run_healthcheck() -> bool {
    let client = match reqwest::Client::builder()
        .timeout(HEALTHCHECK_TIMEOUT)
        .build()
    {
        Ok(client) => client,
        Err(_) => return false,
    };

    match client.get(HEALTHCHECK_URL).send().await {
        Ok(response) => response.status().is_success(),
        Err(_) => false,
    }
}

/// Mints a PowerSync token for `sub` directly, the way `routes::sync_token`
/// does for an authenticated caller — but without a Logto sign-in in front
/// of it. Debug-only (`#[cfg(debug_assertions)]`, checked above too, so this
/// never lands in a release binary or its `--help`): the API mints tokens
/// only for a Logto user it already authenticated, which is exactly the
/// step a manual `/sync/stream` check would otherwise need a full sign-in
/// for. Reads `SYNC_SIGNING_KEY` (and `POWERSYNC_AUDIENCE`, defaulted like
/// `Config::from_env` does) straight from the environment rather than all of
/// `Config`, since minting a token needs neither Postgres nor Logto.
#[cfg(debug_assertions)]
fn mint_dev_token(sub: Option<String>) -> Result<String, String> {
    let sub = sub.ok_or_else(|| "usage: sync-api mint-dev-token <sub>".to_string())?;
    let signing_key_pem = std::env::var("SYNC_SIGNING_KEY")
        .map_err(|_| "SYNC_SIGNING_KEY is not set: run `sync-api gen-key`".to_string())?;
    let audience = std::env::var("POWERSYNC_AUDIENCE")
        .unwrap_or_else(|_| DEFAULT_POWERSYNC_AUDIENCE.to_string());

    let key = sync_api::token::SigningKey::from_base64_pem(&signing_key_pem)
        .map_err(|err| format!("SYNC_SIGNING_KEY: {err}"))?;
    let now = jsonwebtoken::get_current_timestamp();
    Ok(key.mint(&sub, &audience, now))
}

async fn run_serve() -> Result<(), String> {
    let config = Config::from_env()?;
    sync_api::serve(config).await
}

/// A fresh P-256 private key, PKCS#8 PEM, base64-encoded — the format
/// `SYNC_SIGNING_KEY` expects and `token::SigningKey::from_base64_pem`
/// parses; see the unit test below.
fn generate_signing_key_base64_pem() -> Result<String, String> {
    let key = SecretKey::generate();
    let pem = key
        .to_pkcs8_pem(Default::default())
        .map_err(|err| format!("failed to encode the generated key: {err}"))?;
    Ok(BASE64.encode(pem.as_bytes()))
}

#[cfg(test)]
mod tests {
    use p256::pkcs8::DecodePrivateKey;
    use p256::SecretKey;

    use super::generate_signing_key_base64_pem;

    #[test]
    fn gen_key_output_decodes_as_a_p256_pkcs8_pem_key() {
        let base64_pem = generate_signing_key_base64_pem().unwrap();

        let pem_bytes =
            base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &base64_pem)
                .expect("output is valid base64");
        let pem = String::from_utf8(pem_bytes).expect("decoded bytes are valid UTF-8 PEM");

        SecretKey::from_pkcs8_pem(&pem).expect("decoded PEM parses as a P-256 PKCS#8 private key");
    }

    #[test]
    fn gen_key_output_is_accepted_by_sync_signing_key() {
        let base64_pem = generate_signing_key_base64_pem().unwrap();

        sync_api::token::SigningKey::from_base64_pem(&base64_pem)
            .expect("gen-key's own output must parse as a SYNC_SIGNING_KEY");
    }
}
