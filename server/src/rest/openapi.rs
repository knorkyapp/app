//! The OpenAPI 3.1 document of `/api/v1`, built from the route table: the
//! argument schemas come from the same structs the handlers (and the MCP
//! tools) read, so the two cannot drift. Answers are described in words and
//! one example each.

use axum::Json;
use schemars::generate::SchemaSettings;
use schemars::JsonSchema;
use serde_json::{json, Map, Value};

use super::table::{routes, Input, Route};
use super::BASE;
use crate::mcp::server::Tools;

/// `T`'s JSON schema with every part inlined, as the document embeds it.
pub fn schema<T: JsonSchema>() -> Value {
    let mut settings = SchemaSettings::draft2020_12();
    settings.inline_subschemas = true;
    settings.meta_schema = None;
    let mut schema = serde_json::to_value(settings.into_generator().root_schema_for::<T>())
        .expect("a schema is JSON");
    if let Some(fields) = schema.as_object_mut() {
        fields.remove("title");
    }
    schema
}

/// The `{name}` segments of `path`.
fn path_params(path: &str) -> Vec<&str> {
    path.split('/')
        .filter_map(|segment| segment.strip_prefix('{')?.strip_suffix('}'))
        .collect()
}

/// `schema` without the fields the path carries.
fn without(mut schema: Value, names: &[&str]) -> Value {
    if let Some(properties) = schema.get_mut("properties").and_then(Value::as_object_mut) {
        for name in names {
            properties.remove(*name);
        }
    }
    if let Some(required) = schema.get_mut("required").and_then(Value::as_array_mut) {
        required.retain(|r| !names.iter().any(|name| r == name));
    }
    schema
}

/// One query parameter per property of `schema`.
fn query_params(schema: &Value) -> Vec<Value> {
    let required: Vec<&str> = schema["required"]
        .as_array()
        .map(|r| r.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let Some(properties) = schema["properties"].as_object() else {
        return Vec::new();
    };
    properties
        .iter()
        .map(|(name, property)| {
            let mut property = property.clone();
            let description = property
                .as_object_mut()
                .and_then(|p| p.remove("description"))
                .unwrap_or(Value::Null);
            json!({
                "name": name,
                "in": "query",
                "required": required.contains(&name.as_str()),
                "description": description,
                "schema": property,
            })
        })
        .collect()
}

fn error(description: &str) -> Value {
    json!({
        "description": description,
        "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}},
    })
}

/// What a route does, in the words of the MCP tools it does the work of: a
/// REST reader gets the whole description, not a pointer to tools documented
/// nowhere else. The tool names follow, for whoever uses both.
fn description(route: &Route) -> String {
    let tools = Tools::tool_router().list_all();
    let texts: Vec<String> = route
        .tools
        .iter()
        .filter_map(|name| tools.iter().find(|tool| tool.name == *name))
        .filter_map(|tool| tool.description.as_deref().map(str::to_string))
        .collect();
    format!(
        "{}\n\nThe same as the MCP tool {}.",
        texts.join("\n\n"),
        route.tools.join(" and ")
    )
}

fn operation(route: &Route) -> Value {
    let in_path = path_params(route.path);
    let mut parameters: Vec<Value> = in_path
        .iter()
        .map(|name| {
            json!({"name": name, "in": "path", "required": true, "schema": {"type": "string"}})
        })
        .collect();
    let mut op = Map::new();
    op.insert("summary".into(), json!(route.summary));
    op.insert("description".into(), json!(description(route)));
    match &route.input {
        Input::Nothing => {}
        Input::Query(schema) => parameters.extend(query_params(&without(schema(), &in_path))),
        Input::Body(schema) => {
            let schema = without(schema(), &in_path);
            // a body without required fields may be left out entirely
            let required = schema["required"]
                .as_array()
                .is_some_and(|fields| !fields.is_empty());
            op.insert(
                "requestBody".into(),
                json!({
                    "required": required,
                    "content": {"application/json": {"schema": schema}},
                }),
            );
        }
    }
    op.insert("parameters".into(), json!(parameters));
    op.insert(
        "responses".into(),
        json!({
            "200": {
                "description": route.answer,
                "content": {"application/json": {"example": (route.example)()}},
            },
            "400": error("The arguments are malformed."),
            "401": error("No API key, a wrong or expired one, or a token that is not for this API."),
            "402": error("The account's plan does not include the API, or a plan limit refused the change."),
            "404": error("No such id in your account."),
            "422": error("The operation refused the arguments; the error says why."),
            "429": error("Too many requests; slow down."),
            "500": error("The server failed; try again."),
        }),
    );
    Value::Object(op)
}

/// The whole document.
pub fn document() -> Value {
    let mut paths = Map::new();
    for route in routes() {
        let entry = paths
            .entry(route.path.to_string())
            .or_insert_with(|| json!({}));
        entry[route.method.to_lowercase()] = operation(&route);
    }
    json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Time tracking REST API",
            "version": "1",
            "description": "Clients, projects, tasks and to-dos, timers, breaks, time entries, reports and working days of the account the key belongs to. A task is timed (it holds tracked time) or a to-do (a checklist item without time); its type is set when it is created and never changes. Times are ISO 8601; durations in minutes and as h:mm; money in cents of the client's currency.",
        },
        "servers": [{"url": BASE}],
        "security": [{"bearer": []}],
        "paths": paths,
        "components": {
            "securitySchemes": {
                "bearer": {"type": "http", "scheme": "bearer", "description": "An API key (kny_…) from Settings → Account → AI & API."},
            },
            "schemas": {
                "Error": {
                    "type": "object",
                    "required": ["error"],
                    "properties": {"error": {"type": "string"}},
                },
            },
        },
    })
}

/// `GET /api/v1/openapi.json`; needs no key.
pub async fn serve() -> Json<Value> {
    Json(document())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_params_are_the_braced_segments() {
        assert_eq!(path_params("/timers/{task_id}/stop"), ["task_id"]);
        assert!(path_params("/clients").is_empty());
    }

    #[test]
    fn a_schema_loses_the_path_fields() {
        let schema =
            json!({"properties": {"entry_id": {}, "note": {}}, "required": ["entry_id", "note"]});
        assert_eq!(
            without(schema, &["entry_id"]),
            json!({"properties": {"note": {}}, "required": ["note"]})
        );
    }
}
