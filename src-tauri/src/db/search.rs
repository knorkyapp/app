//! The command palette's search across clients, projects and tasks.

use rusqlite::Connection;

use crate::models::SearchResult;

pub fn search(conn: &Connection, query: &str) -> Result<Vec<SearchResult>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let like = format!("%{}%", q.to_lowercase());
    let mut out: Vec<SearchResult> = Vec::new();

    let mut cs = conn
        .prepare("SELECT id, name FROM clients WHERE deleted_at IS NULL AND LOWER(name) LIKE ?1")
        .map_err(|e| e.to_string())?;
    for r in cs
        .query_map([&like], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
    {
        let (id, name) = r.map_err(|e| e.to_string())?;
        out.push(SearchResult {
            kind: "client".into(),
            id,
            label: name,
            context: "Client".into(),
        });
    }

    let mut ps = conn
        .prepare("SELECT id, name FROM projects WHERE deleted_at IS NULL AND LOWER(name) LIKE ?1")
        .map_err(|e| e.to_string())?;
    for r in ps
        .query_map([&like], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
    {
        let (id, name) = r.map_err(|e| e.to_string())?;
        out.push(SearchResult {
            kind: "project".into(),
            id,
            label: name,
            context: "Project".into(),
        });
    }

    let mut ts = conn
        .prepare(
            "SELECT t.id, t.title, p.name FROM tasks t
             LEFT JOIN projects p ON p.id = t.project_id
             WHERE t.deleted_at IS NULL AND (LOWER(t.title) LIKE ?1 OR LOWER(t.notes) LIKE ?1)",
        )
        .map_err(|e| e.to_string())?;
    for r in ts
        .query_map([&like], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
    {
        let (id, title, pname) = r.map_err(|e| e.to_string())?;
        out.push(SearchResult {
            kind: "task".into(),
            id,
            label: title,
            context: pname.unwrap_or_else(|| "Task".into()),
        });
    }

    Ok(out)
}
