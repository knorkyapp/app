//! What an account may do: numeric limits and named features, as one small
//! versioned JSON document. The server stores it per account and enforces
//! it; where it comes from is not this module's business.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub mod editable;
pub mod enforce;
mod scope;
pub mod store;

/// The only document version this server reads and writes.
pub const FORMAT_VERSION: u32 = 1;

/// The feature names a document may list. Anything else is refused, so a
/// typo cannot silently switch nothing on.
pub const KNOWN_FEATURES: [&str; 3] = [CLIENT_SHARE_FEATURE, API_FEATURE, AI_CHAT_FEATURE];

/// The feature that opens the REST API and the MCP tools.
pub const API_FEATURE: &str = "api";

/// The feature that lets a user send clients a link to their page.
pub const CLIENT_SHARE_FEATURE: &str = "client-share";

/// The feature that opens the AI chat in the app, which builds the
/// dashboard's widgets. The server only stores and reports it.
pub const AI_CHAT_FEATURE: &str = "ai-chat";

/// Longest label, in characters.
const MAX_LABEL_CHARS: usize = 40;

/// The four limit keys; each must be present, `null` meaning no limit.
const LIMIT_KEYS: [&str; 4] = ["workspaces", "clients", "projects", "tasks"];

/// How many of each thing an account may have. `None` is no limit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    pub workspaces: Option<u32>,
    pub clients: Option<u32>,
    pub projects: Option<u32>,
    pub tasks: Option<u32>,
}

impl Limits {
    /// True when nothing is limited.
    pub fn is_unlimited(&self) -> bool {
        self.workspaces.is_none()
            && self.clients.is_none()
            && self.projects.is_none()
            && self.tasks.is_none()
    }
}

/// An account's limits and features.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Capabilities {
    pub version: u32,
    /// A short name for people to read, such as "Free"; never matched on.
    pub label: Option<String>,
    pub limits: Limits,
    pub features: Vec<String>,
}

/// The document as it arrives; `Capabilities::parse` checks the rest.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Wire {
    version: u32,
    label: Option<String>,
    limits: Limits,
    features: Vec<String>,
}

impl Capabilities {
    /// No limits and every known feature: what an account has when nothing
    /// says otherwise.
    pub fn unlimited() -> Capabilities {
        Capabilities {
            version: FORMAT_VERSION,
            label: None,
            limits: Limits {
                workspaces: None,
                clients: None,
                projects: None,
                tasks: None,
            },
            features: KNOWN_FEATURES.iter().map(|f| (*f).to_string()).collect(),
        }
    }

    /// Reads a document, refusing anything the format does not allow. The
    /// error names the offending field.
    pub fn parse(value: &Value) -> Result<Capabilities, String> {
        check_limits(value)?;
        let wire: Wire = serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        if wire.version != FORMAT_VERSION {
            return Err(format!("version must be {FORMAT_VERSION}"));
        }
        check_label(wire.label.as_deref())?;
        check_features(&wire.features)?;
        Ok(Capabilities {
            version: wire.version,
            label: wire.label,
            limits: wire.limits,
            features: wire.features,
        })
    }
}

/// `limits` must be an object holding all four keys, each a whole number or
/// `null`. Serde would read a missing key as `None`; the format says it is an
/// error.
fn check_limits(value: &Value) -> Result<(), String> {
    let limits = value
        .get("limits")
        .and_then(Value::as_object)
        .ok_or("limits must be an object")?;
    for key in LIMIT_KEYS {
        match limits.get(key) {
            None => return Err(format!("limits.{key} is required")),
            Some(Value::Null) => {}
            Some(v) if v.as_u64().is_some_and(|n| u32::try_from(n).is_ok()) => {}
            Some(_) => return Err(format!("limits.{key} must be a whole number or null")),
        }
    }
    Ok(())
}

fn check_label(label: Option<&str>) -> Result<(), String> {
    let Some(label) = label else { return Ok(()) };
    if label.trim().is_empty() {
        return Err("label must not be empty".to_string());
    }
    if label.chars().count() > MAX_LABEL_CHARS {
        return Err(format!(
            "label must be at most {MAX_LABEL_CHARS} characters"
        ));
    }
    Ok(())
}

fn check_features(features: &[String]) -> Result<(), String> {
    for (i, feature) in features.iter().enumerate() {
        if !KNOWN_FEATURES.contains(&feature.as_str()) {
            return Err(format!("features: unknown feature \"{feature}\""));
        }
        if features[..i].contains(feature) {
            return Err(format!("features: \"{feature}\" is listed twice"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn free() -> serde_json::Value {
        json!({"version":1,"label":"Free","limits":{"workspaces":1,"clients":1,"projects":1,"tasks":null},"features":[]})
    }

    #[test]
    fn api_is_a_known_feature() {
        let mut value = free();
        value["features"] = json!([API_FEATURE]);
        assert_eq!(
            Capabilities::parse(&value).unwrap().features,
            vec!["api".to_string()]
        );
        assert!(Capabilities::unlimited()
            .features
            .contains(&"api".to_string()));
    }

    #[test]
    fn ai_chat_is_a_known_feature() {
        let mut value = free();
        value["features"] = json!([AI_CHAT_FEATURE]);
        assert_eq!(
            Capabilities::parse(&value).unwrap().features,
            vec!["ai-chat".to_string()]
        );
        assert!(Capabilities::unlimited()
            .features
            .contains(&"ai-chat".to_string()));
    }

    fn paid() -> serde_json::Value {
        json!({"version":1,"label":"Pro","limits":{"workspaces":null,"clients":null,"projects":null,"tasks":null},"features":["client-share"]})
    }

    #[test]
    fn unlimited_allows_everything() {
        let caps = Capabilities::unlimited();
        assert_eq!(caps.version, 1);
        assert_eq!(caps.label, None);
        assert_eq!(caps.limits.workspaces, None);
        assert_eq!(caps.limits.clients, None);
        assert_eq!(caps.limits.projects, None);
        assert_eq!(caps.limits.tasks, None);
        assert_eq!(
            caps.features,
            vec![
                "client-share".to_string(),
                "api".to_string(),
                "ai-chat".to_string()
            ]
        );
        assert!(caps.limits.is_unlimited());
    }

    #[test]
    fn a_limited_account_is_not_unlimited() {
        let caps = Capabilities::parse(&free()).unwrap();
        assert!(!caps.limits.is_unlimited());
    }

    #[test]
    fn parses_a_free_account() {
        let caps = Capabilities::parse(&free()).unwrap();
        assert_eq!(caps.label.as_deref(), Some("Free"));
        assert_eq!(caps.limits.workspaces, Some(1));
        assert_eq!(caps.limits.clients, Some(1));
        assert_eq!(caps.limits.projects, Some(1));
        assert_eq!(caps.limits.tasks, None);
        assert!(caps.features.is_empty());
    }

    #[test]
    fn serialises_back_to_the_same_json() {
        for v in [free(), paid()] {
            let caps = Capabilities::parse(&v).unwrap();
            assert_eq!(serde_json::to_value(caps).unwrap(), v);
        }
    }

    fn with(path: &[&str], value: serde_json::Value) -> serde_json::Value {
        let mut v = free();
        let mut at = &mut v;
        for key in &path[..path.len() - 1] {
            at = &mut at[*key];
        }
        at[path[path.len() - 1]] = value;
        v
    }

    fn without(path: &[&str]) -> serde_json::Value {
        let mut v = free();
        let mut at = &mut v;
        for key in &path[..path.len() - 1] {
            at = &mut at[*key];
        }
        at.as_object_mut().unwrap().remove(path[path.len() - 1]);
        v
    }

    #[test]
    fn refuses_what_the_contract_does_not_allow() {
        let cases = [
            ("version 2", with(&["version"], json!(2))),
            ("missing limits", without(&["limits"])),
            ("limits not an object", with(&["limits"], json!(5))),
            ("missing limit key", without(&["limits", "tasks"])),
            ("unknown top-level key", with(&["extra"], json!(1))),
            ("unknown limits key", with(&["limits", "seats"], json!(1))),
            ("negative limit", with(&["limits", "clients"], json!(-1))),
            ("fractional limit", with(&["limits", "clients"], json!(1.5))),
            ("string limit", with(&["limits", "clients"], json!("1"))),
            (
                "limit too large",
                with(&["limits", "clients"], json!(4_294_967_296_u64)),
            ),
            ("unknown feature", with(&["features"], json!(["ai"]))),
            (
                "duplicate feature",
                with(&["features"], json!(["client-share", "client-share"])),
            ),
            (
                "features not a list",
                with(&["features"], json!("client-share")),
            ),
            ("label too long", with(&["label"], json!("x".repeat(41)))),
            ("empty label", with(&["label"], json!(""))),
            ("blank label", with(&["label"], json!("   "))),
            ("label not a string", with(&["label"], json!(5))),
            ("not an object", json!([])),
        ];
        for (name, value) in cases {
            assert!(Capabilities::parse(&value).is_err(), "{name} was accepted");
        }
    }

    #[test]
    fn accepts_the_edges() {
        let longest = with(&["label"], json!("x".repeat(40)));
        assert!(Capabilities::parse(&longest).is_ok());
        let none = with(&["label"], serde_json::Value::Null);
        assert_eq!(Capabilities::parse(&none).unwrap().label, None);
        let max = with(&["limits", "clients"], json!(u32::MAX));
        assert_eq!(
            Capabilities::parse(&max).unwrap().limits.clients,
            Some(u32::MAX)
        );
        let zero = with(&["limits", "clients"], json!(0));
        assert_eq!(Capabilities::parse(&zero).unwrap().limits.clients, Some(0));
    }

    #[test]
    fn error_names_the_field() {
        let err = Capabilities::parse(&with(&["limits", "clients"], json!(-1))).unwrap_err();
        assert_eq!(err, "limits.clients must be a whole number or null");
        let err = Capabilities::parse(&without(&["limits", "tasks"])).unwrap_err();
        assert!(err.contains("limits.tasks"), "{err}");
        let err = Capabilities::parse(&with(&["features"], json!(["ai"]))).unwrap_err();
        assert!(err.contains("ai"), "{err}");
    }
}
