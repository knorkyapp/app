//! Projects: create them and change them, as the app does
//! (`src/storage/sql/projects.ts`). A project's client is in the project's
//! workspace; the account's limits and read-only projects hold through the
//! [`Writer`].

use chrono::Utc;
use serde_json::{json, Map, Value};
use sqlx::{PgConnection, PgPool};

use super::args::{CreateProject, UpdateProject};
use super::catalog::{valid_color, valid_name, valid_rate, workspace_for};
use super::channel::Channel;
use super::clock::{iso, new_id};
use super::error::OpError;
use super::writes::Writer;
use crate::capabilities::editable::is_default_project;
use crate::capabilities::Capabilities;
use crate::schema::Columns;
use crate::task_types;

/// A task type new tasks of a project get.
fn valid_task_type(kind: &str) -> Result<String, OpError> {
    if !task_types::KNOWN.contains(&kind) {
        return Err(OpError::Refused(
            "default_task_type must be timed or todo.".to_string(),
        ));
    }
    Ok(kind.to_string())
}

/// The workspace of a live client of the caller.
async fn client_workspace(
    conn: &mut PgConnection,
    user: &str,
    client_id: &str,
) -> Result<String, OpError> {
    sqlx::query_scalar!(
        "SELECT workspace_id FROM clients WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL",
        user,
        client_id,
    )
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(OpError::NotFound("client"))
}

fn other_workspace() -> OpError {
    OpError::Refused("That client belongs to another workspace than the project.".to_string())
}

/// One live project of the caller as the project tools answer with it.
async fn project_json(conn: &mut PgConnection, user: &str, id: &str) -> Result<Value, OpError> {
    let row = sqlx::query!(
        r#"SELECT p.id, p.workspace_id, p.client_id, c.name AS "client?", p.name, p.color,
                  p.hourly_rate_cents, p.default_task_type, p.archived
           FROM projects p
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE p.user_id = $1 AND p.id = $2 AND p.deleted_at IS NULL"#,
        user,
        id,
    )
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(OpError::NotFound("project"))?;
    Ok(json!({"project": {
        "id": row.id, "name": row.name, "color": row.color,
        "client_id": row.client_id, "client": row.client,
        "hourly_rate_cents": row.hourly_rate_cents,
        "default_task_type": row.default_task_type,
        "workspace_id": row.workspace_id, "archived": row.archived != 0,
    }}))
}

/// A new project, for a client or for none.
pub async fn create(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &CreateProject,
) -> Result<Value, OpError> {
    let name = valid_name(&args.name, "project")?;
    let color = valid_color(args.color.as_deref())?;
    let rate = args.hourly_rate_cents.map(valid_rate).transpose()?;
    let kind = valid_task_type(args.default_task_type.as_deref().unwrap_or("timed"))?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let workspace = match &args.client_id {
        Some(client) => {
            let of_client = client_workspace(&mut tx, user, client).await?;
            if args.workspace_id.as_ref().is_some_and(|w| *w != of_client) {
                return Err(other_workspace());
            }
            of_client
        }
        None => workspace_for(&mut *tx, user, args.workspace_id.as_deref()).await?,
    };
    let id = new_id();
    let now = iso(Utc::now());
    writer
        .put(
            &mut tx,
            "projects",
            &id,
            json!({"workspace_id": workspace, "client_id": args.client_id, "name": name,
                   "color": color, "hourly_rate_cents": rate, "default_task_type": kind,
                   "archived": 0, "created_at": now, "updated_at": now, "deleted_at": null}),
        )
        .await?;
    let answer = project_json(&mut tx, user, &id).await?;
    tx.commit().await?;
    Ok(answer)
}

/// The columns an update names, checked; refused when it names none. The
/// client is checked against the workspace in [`update`].
fn project_patch(args: &UpdateProject) -> Result<Map<String, Value>, OpError> {
    let mut set = Map::new();
    if let Some(name) = &args.name {
        set.insert("name".into(), json!(valid_name(name, "project")?));
    }
    if let Some(color) = &args.color {
        set.insert("color".into(), json!(valid_color(Some(color))?));
    }
    if let Some(client) = &args.client_id {
        set.insert("client_id".into(), json!(client));
    }
    if let Some(rate) = args.hourly_rate_cents {
        let rate = rate.map(valid_rate).transpose()?;
        set.insert("hourly_rate_cents".into(), json!(rate));
    }
    if let Some(kind) = &args.default_task_type {
        set.insert("default_task_type".into(), json!(valid_task_type(kind)?));
    }
    if let Some(archived) = args.archived {
        set.insert("archived".into(), json!(i32::from(archived)));
    }
    if set.is_empty() {
        return Err(OpError::Refused(
            "Give name, color, client_id, hourly_rate_cents, default_task_type, archived or several."
                .to_string(),
        ));
    }
    Ok(set)
}

/// Changes the given fields of a live project of the caller, archived or not.
pub async fn update(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &UpdateProject,
) -> Result<Value, OpError> {
    let mut set = project_patch(args)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    // refused as not found before any write, also for another user's id
    let now = project_json(&mut tx, user, &args.project_id).await?;
    let project = &now["project"];
    if let Some(client) = &args.client_id {
        let current = project["client_id"].as_str();
        if is_default_project(&args.project_id, current) {
            return Err(OpError::Refused(
                "A client's own \"no project\" stays with its client.".to_string(),
            ));
        }
        if let Some(client) = client {
            let of_client = client_workspace(&mut tx, user, client).await?;
            if project["workspace_id"].as_str() != Some(of_client.as_str()) {
                return Err(other_workspace());
            }
        }
    }
    set.insert("updated_at".into(), json!(iso(Utc::now())));
    writer
        .patch(&mut tx, "projects", &args.project_id, Value::Object(set))
        .await?;
    let answer = project_json(&mut tx, user, &args.project_id).await?;
    tx.commit().await?;
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nothing() -> UpdateProject {
        UpdateProject {
            project_id: "p1".into(),
            name: None,
            color: None,
            client_id: None,
            hourly_rate_cents: None,
            default_task_type: None,
            archived: None,
        }
    }

    #[test]
    fn an_update_naming_nothing_is_refused() {
        assert!(project_patch(&nothing()).is_err());
    }

    #[test]
    fn a_null_client_takes_the_project_off_its_client() {
        let update = UpdateProject {
            client_id: Some(None),
            ..nothing()
        };
        assert_eq!(project_patch(&update).unwrap()["client_id"], Value::Null);
    }

    #[test]
    fn the_default_task_type_is_timed_or_todo() {
        assert!(valid_task_type("todo").is_ok());
        assert!(valid_task_type("bug").is_err());
        let update = UpdateProject {
            default_task_type: Some("bug".into()),
            ..nothing()
        };
        assert!(project_patch(&update).is_err());
    }
}
