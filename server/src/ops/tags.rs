//! Tags: list and create them, and put them on tasks or take them off, as
//! the app does (`src/storage/sql/tags.ts`, `replaceTaskTags`).

use chrono::Utc;
use serde_json::{json, Value};
use sqlx::PgPool;

use super::args::{CreateTag, ListTags, TaskTag};
use super::catalog::{valid_color, valid_name, workspace_for};
use super::channel::Channel;
use super::clock::{iso, new_id};
use super::error::OpError;
use super::reads;
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// The caller's live tags, by name; archived ones only when asked.
pub async fn list(pool: &PgPool, user: &str, args: ListTags) -> Result<Value, OpError> {
    let include_archived = args.include_archived.unwrap_or(false);
    let rows = sqlx::query!(
        r#"SELECT id, workspace_id, name, color, archived FROM tags
           WHERE user_id = $1 AND deleted_at IS NULL
             AND ($2 OR archived = 0)
             AND ($3::text IS NULL OR workspace_id = $3)
           ORDER BY lower(name), id"#,
        user,
        include_archived,
        args.workspace_id,
    )
    .fetch_all(pool)
    .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({"id": r.id, "name": r.name, "color": r.color,
                   "workspace_id": r.workspace_id, "archived": r.archived != 0})
        })
        .collect();
    Ok(json!(list))
}

/// A new tag in a workspace. A name the workspace already has, in any
/// case and archived ones included, is refused, as the app refuses it.
pub async fn create(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &CreateTag,
) -> Result<Value, OpError> {
    let name = valid_name(&args.name, "tag")?;
    let color = valid_color(args.color.as_deref())?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let workspace = workspace_for(&mut *tx, user, args.workspace_id.as_deref()).await?;
    let taken = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM tags
             WHERE user_id = $1 AND workspace_id = $2 AND deleted_at IS NULL
               AND lower(trim(name)) = lower($3)) AS "taken!""#,
        user,
        workspace,
        name,
    )
    .fetch_one(&mut *tx)
    .await?;
    if taken {
        return Err(OpError::Refused(format!(
            "A tag named \"{name}\" already exists in that workspace (it may be archived)."
        )));
    }
    let id = new_id();
    let now = iso(Utc::now());
    writer
        .put(
            &mut tx,
            "tags",
            &id,
            json!({"workspace_id": workspace, "name": name, "color": color, "archived": 0,
                   "created_at": now, "updated_at": now, "deleted_at": null}),
        )
        .await?;
    tx.commit().await?;
    Ok(
        json!({"tag": {"id": id, "name": name, "color": color, "workspace_id": workspace, "archived": false}}),
    )
}

/// The task and the tag of a tagging call, both live and of the caller,
/// the tag in the task's workspace.
async fn task_and_tag(
    conn: &mut sqlx::PgConnection,
    user: &str,
    args: &TaskTag,
) -> Result<(reads::TaskRow, TagRow), OpError> {
    let task = reads::task(&mut *conn, user, &args.task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    let tag = sqlx::query_as!(
        TagRow,
        r#"SELECT g.id, g.name, (g.archived <> 0) AS "archived!",
                  (g.workspace_id = p.workspace_id) AS "same_workspace!"
           FROM tags g
           JOIN projects p ON p.user_id = $1 AND p.id = $3
           WHERE g.user_id = $1 AND g.id = $2 AND g.deleted_at IS NULL"#,
        user,
        args.tag_id,
        task.project_id,
    )
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(OpError::NotFound("tag"))?;
    if !tag.same_workspace {
        return Err(OpError::Refused(
            "That tag belongs to another workspace than the task.".to_string(),
        ));
    }
    Ok((task, tag))
}

struct TagRow {
    id: String,
    name: String,
    archived: bool,
    same_workspace: bool,
}

/// The id the app gives a task's tag: derived from the pair, so two devices
/// tagging the same task with the same tag write one row.
fn pair_id(task_id: &str, tag_id: &str) -> String {
    format!("{task_id}:{tag_id}")
}

/// Puts a tag on a task; a task that has it already keeps it, unchanged.
pub async fn tag_task(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &TaskTag,
) -> Result<Value, OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let (task, tag) = task_and_tag(&mut tx, user, args).await?;
    if tag.archived {
        return Err(OpError::Refused(
            "That tag is archived; unarchive it in the app first.".to_string(),
        ));
    }
    let id = pair_id(&task.id, &tag.id);
    let has = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM task_tags WHERE user_id = $1 AND id = $2) AS "has!""#,
        user,
        id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if !has {
        writer
            .put(
                &mut tx,
                "task_tags",
                &id,
                json!({"task_id": task.id, "tag_id": tag.id}),
            )
            .await?;
    }
    tx.commit().await?;
    Ok(json!({"task_id": task.id, "tag": {"id": tag.id, "name": tag.name}, "changed": !has}))
}

/// Takes a tag off a task; a task without it stays as it is.
pub async fn untag_task(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &TaskTag,
) -> Result<Value, OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let (task, tag) = task_and_tag(&mut tx, user, args).await?;
    let id = pair_id(&task.id, &tag.id);
    let has = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM task_tags WHERE user_id = $1 AND id = $2) AS "has!""#,
        user,
        id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if has {
        writer.delete(&mut tx, "task_tags", &id).await?;
    }
    tx.commit().await?;
    Ok(json!({"task_id": task.id, "tag": {"id": tag.id, "name": tag.name}, "changed": has}))
}
