//! The dashboard's widget schema (`server/dashboard/widget.schema.json`) is
//! generated from the app's catalog (`src/dashboard/catalog`) and committed,
//! because this crate builds without Node. These checks run the app's own
//! fixtures through it, so the schema the server will hold agents to takes
//! exactly what the app renders, and refuses what the app refuses.

use serde_json::Value;

const SCHEMA: &str = include_str!("../dashboard/widget.schema.json");
const VALID: &str = include_str!("../../src/dashboard/fixtures/widgets.json");
const INVALID: &str = include_str!("../../src/dashboard/fixtures/invalid.json");

fn validator() -> jsonschema::Validator {
    let schema: Value = serde_json::from_str(SCHEMA).expect("the schema is JSON");
    jsonschema::draft202012::new(&schema).expect("the schema compiles")
}

#[test]
fn takes_every_example_widget() {
    let validator = validator();
    let widgets: Vec<Value> = serde_json::from_str(VALID).unwrap();
    assert!(!widgets.is_empty());
    for widget in &widgets {
        let errors: Vec<String> = validator
            .iter_errors(&widget["spec"])
            .map(|e| format!("{}: {e}", e.instance_path()))
            .collect();
        assert!(errors.is_empty(), "{}: {errors:?}", widget["id"]);
    }
}

/// Each refusal points into the spec at, or above, the place the app's own
/// validator names, so an agent reading it knows what to fix.
#[test]
fn refuses_every_broken_spec_where_the_app_does() {
    let validator = validator();
    let cases: Vec<Value> = serde_json::from_str(INVALID).unwrap();
    assert!(!cases.is_empty());
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let want = case["path"].as_str().unwrap();
        let paths: Vec<String> = validator
            .iter_errors(&case["spec"])
            .map(|e| e.instance_path().to_string())
            .collect();
        assert!(!paths.is_empty(), "{name}: taken, should be refused");
        assert!(
            paths.iter().any(|p| want.starts_with(p.as_str())),
            "{name}: errors at {paths:?}, none at or above {want}"
        );
    }
}

#[test]
fn says_which_prop_is_wrong() {
    let validator = validator();
    let spec: Value = serde_json::json!({
        "root": "a",
        "elements": { "a": { "type": "Chart", "props": {
            "kind": "bar", "measure": "hours",
            "source": { "kind": "report", "range": "thisMonth", "groupBy": ["weekday"] }
        }}}
    });
    let errors: Vec<String> = validator
        .iter_errors(&spec)
        .map(|e| format!("{} {e}", e.instance_path()))
        .collect();
    assert!(
        errors
            .iter()
            .any(|e| e.starts_with("/elements/a/props/source/groupBy/0 ")),
        "{errors:?}"
    );
}
