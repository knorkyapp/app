//! Search.

use super::*;

#[test]
fn search_matches_and_blank_returns_empty() {
    let c = mem();
    let ws = make_workspace(&c);
    let cust = create_client(
        &c,
        NewClient {
            workspace_id: ws.clone(),
            name: "Acme Corp".into(),
            color: "#ff0000".into(),
            icon: String::new(),
            hourly_rate_cents: None,
            currency: "EUR".into(),
            lexware_contact_id: None,
            tax_type: "net".into(),
            tax_rate_percentage: 19.0,
            goals: vec![],
        },
    )
    .unwrap();
    let proj = create_project(
        &c,
        NewProject {
            workspace_id: ws,
            name: "Marketing Site".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    create_task(
        &c,
        NewTask {
            project_id: proj.id.clone(),
            title: "Write copy".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    let hits = search(&c, "market").unwrap();
    assert!(hits.iter().any(|h| h.kind == "project" && h.id == proj.id));
    assert!(search(&c, "   ").unwrap().is_empty());
}
