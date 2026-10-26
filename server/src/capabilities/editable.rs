//! The editable set: which of a limited account's workspaces, clients and
//! projects it may still change. The oldest N of each, where N is the limit;
//! a client only counts inside an editable workspace, a project only inside
//! an editable workspace and under an editable client (or none). Everything
//! else stays readable but read-only, so a lower limit never hides data.
//!
//! `server/tests/fixtures/editable-set.json` holds the cases; any other
//! implementation of this rule, such as an app's, must pass the same file.

use std::cmp::Ordering;
use std::collections::HashSet;

use chrono::{DateTime, Utc};

use super::Limits;

/// The suffix of a client's default project id: `<client id>:no-project`.
const DEFAULT_PROJECT_SUFFIX: &str = ":no-project";

/// One workspace, client or project, as the rule needs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Node {
    pub id: String,
    pub created_at: String,
    pub workspace_id: Option<String>,
    pub client_id: Option<String>,
}

/// An account's workspaces, clients and projects that are not soft-deleted.
/// Archived rows are in it.
#[derive(Debug, Clone, Default)]
pub struct Tree {
    pub workspaces: Vec<Node>,
    pub clients: Vec<Node>,
    pub projects: Vec<Node>,
}

/// The ids [`editable_set`] chose.
#[derive(Debug, Clone)]
pub struct EditableSet {
    workspaces: HashSet<String>,
    clients: HashSet<String>,
    projects: HashSet<String>,
}

impl EditableSet {
    pub fn workspace(&self, id: &str) -> bool {
        self.workspaces.contains(id)
    }

    pub fn client(&self, id: &str) -> bool {
        self.clients.contains(id)
    }

    /// Whether a project that is not a default project is editable. A
    /// default project is editable when its client is: ask [`Self::client`].
    pub fn project(&self, id: &str) -> bool {
        self.projects.contains(id)
    }
}

/// The editable workspaces, clients and projects of `tree` under `limits`.
pub fn editable_set(limits: &Limits, tree: &Tree) -> EditableSet {
    let workspaces = oldest(&tree.workspaces, limits.workspaces, |_| true);
    let in_editable_workspace = |node: &Node| {
        node.workspace_id
            .as_ref()
            .is_some_and(|id| workspaces.contains(id))
    };
    let clients = oldest(&tree.clients, limits.clients, in_editable_workspace);
    let projects = oldest(&tree.projects, limits.projects, |node| {
        !is_default_project(&node.id, node.client_id.as_deref())
            && in_editable_workspace(node)
            && node
                .client_id
                .as_ref()
                .is_none_or(|id| clients.contains(id))
    });
    EditableSet {
        workspaces,
        clients,
        projects,
    }
}

/// Whether project `id` is its client's default project: `client_id` is
/// set and `id` is that client's id plus `:no-project`.
pub fn is_default_project(id: &str, client_id: Option<&str>) -> bool {
    client_id.is_some_and(|client| {
        id.strip_suffix(DEFAULT_PROJECT_SUFFIX) == Some(client) && !client.is_empty()
    })
}

/// The ids of the first `limit` nodes that are `eligible`, oldest first;
/// all of them when `limit` is `None`.
fn oldest(nodes: &[Node], limit: Option<u32>, eligible: impl Fn(&Node) -> bool) -> HashSet<String> {
    let mut candidates: Vec<(Option<DateTime<Utc>>, &Node)> = nodes
        .iter()
        .filter(|node| eligible(node))
        .map(|node| (created(node), node))
        .collect();
    candidates.sort_by(by_age);
    let take = limit.map_or(usize::MAX, |n| usize::try_from(n).unwrap_or(usize::MAX));
    candidates
        .into_iter()
        .take(take)
        .map(|(_, node)| node.id.clone())
        .collect()
}

fn created(node: &Node) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(&node.created_at)
        .ok()
        .map(|time| time.with_timezone(&Utc))
}

/// By `created_at` as an instant, one that does not parse after every one
/// that does; then by id.
fn by_age(a: &(Option<DateTime<Utc>>, &Node), b: &(Option<DateTime<Utc>>, &Node)) -> Ordering {
    let time = match (a.0, b.0) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    };
    time.then_with(|| a.1.id.cmp(&b.1.id))
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        limits: Limits,
        workspaces: Vec<FixtureNode>,
        clients: Vec<FixtureNode>,
        projects: Vec<FixtureNode>,
        editable: Editable,
    }

    #[derive(Deserialize)]
    struct FixtureNode {
        id: String,
        created_at: String,
        #[serde(default)]
        workspace_id: Option<String>,
        #[serde(default)]
        client_id: Option<String>,
    }

    #[derive(Deserialize)]
    struct Editable {
        workspaces: Vec<String>,
        clients: Vec<String>,
        projects: Vec<String>,
    }

    fn nodes(fixture: &[FixtureNode]) -> Vec<Node> {
        fixture
            .iter()
            .map(|n| Node {
                id: n.id.clone(),
                created_at: n.created_at.clone(),
                workspace_id: n.workspace_id.clone(),
                client_id: n.client_id.clone(),
            })
            .collect()
    }

    fn check(case: &str, kind: &str, all: &[Node], editable: &[String], is: impl Fn(&str) -> bool) {
        for node in all {
            let expected = editable.contains(&node.id);
            assert_eq!(
                is(&node.id),
                expected,
                "{case}: {kind} {} should be {}",
                node.id,
                if expected { "editable" } else { "read-only" }
            );
        }
        for id in editable {
            assert!(
                all.iter().any(|node| &node.id == id),
                "{case}: {kind} {id} is listed as editable but not in the input"
            );
        }
    }

    #[test]
    fn fixture_cases() {
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../../tests/fixtures/editable-set.json"))
                .expect("the fixture parses");
        assert!(!cases.is_empty());
        for case in &cases {
            let tree = Tree {
                workspaces: nodes(&case.workspaces),
                clients: nodes(&case.clients),
                projects: nodes(&case.projects),
            };
            let set = editable_set(&case.limits, &tree);
            check(
                &case.name,
                "workspace",
                &tree.workspaces,
                &case.editable.workspaces,
                |id| set.workspace(id),
            );
            check(
                &case.name,
                "client",
                &tree.clients,
                &case.editable.clients,
                |id| set.client(id),
            );
            check(
                &case.name,
                "project",
                &tree.projects,
                &case.editable.projects,
                |id| set.project(id),
            );
        }
    }

    #[test]
    fn is_default_project_needs_its_own_client() {
        assert!(is_default_project("c1:no-project", Some("c1")));
        assert!(!is_default_project("c1:no-project", Some("c2")));
        assert!(!is_default_project("c1:no-project", None));
        assert!(!is_default_project(":no-project", Some("")));
    }
}
