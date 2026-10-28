//! Where a row sits for the read-only check (`enforce`): the workspace,
//! client and project above it, found through its parent chain, and the
//! account's tree the editable set is worked out from.

use serde_json::Value;
use sqlx::PgConnection;

use super::editable::{is_default_project, EditableSet, Node, Tree};
use crate::apply::validate::ValidOp;
use crate::apply::write::CurrentRow;

pub(super) fn text<'a>(row: &'a CurrentRow, column: &str) -> Option<&'a str> {
    row.get(column).and_then(Value::as_str)
}

/// The workspace, client and project a row sits under. A default project
/// counts as its client.
#[derive(Debug, Default)]
pub(super) struct Scope {
    workspace: Option<String>,
    client: Option<String>,
    project: Option<String>,
}

impl Scope {
    pub(super) fn is_empty(&self) -> bool {
        self.workspace.is_none() && self.client.is_none() && self.project.is_none()
    }

    /// Whether no id in the scope is an alive row outside `set`. An id that
    /// is not in `tree` (a soft-deleted ancestor) adds nothing: a row under
    /// it is written deleted, as it would be on any account.
    pub(super) fn within(&self, set: &EditableSet, tree: &Tree) -> bool {
        let fits = |id: Option<&str>, nodes: &[Node], editable: &dyn Fn(&str) -> bool| {
            id.is_none_or(|id| editable(id) || !nodes.iter().any(|node| node.id == id))
        };
        fits(self.workspace.as_deref(), &tree.workspaces, &|id| {
            set.workspace(id)
        }) && fits(self.client.as_deref(), &tree.clients, &|id| set.client(id))
            && fits(self.project.as_deref(), &tree.projects, &|id| {
                set.project(id)
            })
    }
}

/// The scope of `op`'s row placed as `place`. A workspace, client or
/// project's own id is in it only when the row `existed_alive`: a new one
/// is the count's business. A parent that is not found adds nothing; the
/// parent check has refused the op already.
pub(super) async fn scope(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
    place: &CurrentRow,
    existed_alive: bool,
) -> Result<Scope, sqlx::Error> {
    let own = existed_alive.then(|| op.id.clone());
    Ok(match op.table {
        "workspaces" => Scope {
            workspace: own,
            ..Scope::default()
        },
        "clients" => Scope {
            workspace: text(place, "workspace_id").map(str::to_string),
            client: own,
            project: None,
        },
        "projects" => project_scope(
            &op.id,
            text(place, "workspace_id"),
            text(place, "client_id"),
            existed_alive,
        ),
        "tasks" => match text(place, "project_id") {
            Some(project) => under_project(conn, user_id, project).await?,
            None => Scope::default(),
        },
        "time_entries" | "task_links" | "task_tags" | "task_field_values" => {
            match text(place, "task_id") {
                Some(task) => under_task(conn, user_id, task).await?,
                None => Scope::default(),
            }
        }
        "client_goals" | "invoice_exports" => match text(place, "client_id") {
            Some(client) => under_client(conn, user_id, client).await?,
            None => Scope::default(),
        },
        _ => Scope::default(),
    })
}

/// A project's scope: its workspace, its client, and itself unless it is
/// its client's default project or `with_itself` is false.
fn project_scope(
    id: &str,
    workspace_id: Option<&str>,
    client_id: Option<&str>,
    with_itself: bool,
) -> Scope {
    let default = is_default_project(id, client_id);
    Scope {
        workspace: workspace_id.map(str::to_string),
        client: client_id.map(str::to_string),
        project: (with_itself && !default).then(|| id.to_string()),
    }
}

async fn under_project(
    conn: &mut PgConnection,
    user_id: &str,
    project_id: &str,
) -> Result<Scope, sqlx::Error> {
    let project = sqlx::query!(
        "SELECT workspace_id, client_id FROM projects WHERE id = $1 AND user_id = $2",
        project_id,
        user_id
    )
    .fetch_optional(&mut *conn)
    .await?;
    Ok(project.map_or_else(Scope::default, |p| {
        project_scope(
            project_id,
            Some(&p.workspace_id),
            p.client_id.as_deref(),
            true,
        )
    }))
}

async fn under_task(
    conn: &mut PgConnection,
    user_id: &str,
    task_id: &str,
) -> Result<Scope, sqlx::Error> {
    let project = sqlx::query_scalar!(
        "SELECT project_id FROM tasks WHERE id = $1 AND user_id = $2",
        task_id,
        user_id
    )
    .fetch_optional(&mut *conn)
    .await?;
    match project {
        Some(project) => under_project(conn, user_id, &project).await,
        None => Ok(Scope::default()),
    }
}

async fn under_client(
    conn: &mut PgConnection,
    user_id: &str,
    client_id: &str,
) -> Result<Scope, sqlx::Error> {
    let workspace = sqlx::query_scalar!(
        "SELECT workspace_id FROM clients WHERE id = $1 AND user_id = $2",
        client_id,
        user_id
    )
    .fetch_optional(&mut *conn)
    .await?;
    Ok(workspace.map_or_else(Scope::default, |workspace| Scope {
        workspace: Some(workspace),
        client: Some(client_id.to_string()),
        project: None,
    }))
}

/// The user's workspaces, clients and projects that are not soft-deleted.
pub(super) async fn load_tree(conn: &mut PgConnection, user_id: &str) -> Result<Tree, sqlx::Error> {
    let workspaces = sqlx::query!(
        "SELECT id, created_at FROM workspaces WHERE user_id = $1 AND deleted_at IS NULL",
        user_id
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|r| Node {
        id: r.id,
        created_at: r.created_at,
        workspace_id: None,
        client_id: None,
    })
    .collect();
    let clients = sqlx::query!(
        "SELECT id, created_at, workspace_id FROM clients WHERE user_id = $1 AND deleted_at IS NULL",
        user_id
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|r| Node {
        id: r.id,
        created_at: r.created_at,
        workspace_id: Some(r.workspace_id),
        client_id: None,
    })
    .collect();
    let projects = sqlx::query!(
        "SELECT id, created_at, workspace_id, client_id FROM projects \
         WHERE user_id = $1 AND deleted_at IS NULL",
        user_id
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|r| Node {
        id: r.id,
        created_at: r.created_at,
        workspace_id: Some(r.workspace_id),
        client_id: r.client_id,
    })
    .collect();
    Ok(Tree {
        workspaces,
        clients,
        projects,
    })
}
