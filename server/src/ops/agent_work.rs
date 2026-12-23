//! `record_agent_work`: what a coding agent (Claude Code, Codex, ...) did in
//! one session on a task and day — its working time, turns and tokens — as
//! its add-on reports it. Never the person's working time: no total of
//! theirs reads `agent_work`.
//!
//! A report carries the session's totals so far, not an increment, and one
//! row per agent, day, task and session holds them. Reports can come twice
//! or out of order, so each counter only ever rises: the row keeps the
//! larger of what it has and what was sent, `started_at` the earlier,
//! `last_at` the later. The row is read and written in one transaction
//! under a lock on its id, through the shared `Writer`, so PowerSync and
//! the change log see the write.
//!
//! A report sent while the agent still works says so (`working`): the row
//! then holds until when it counts as working (`working_until`), which the
//! apps show on the task. The report that ends the turn clears it, and the
//! limit does for an agent that never sends one.

use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use sqlx::{PgConnection, PgPool};

use super::channel::Channel;
use super::clock::{self, iso};
use super::error::OpError;
use super::totals::{date, refused};
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// The longest agent key, in characters.
const AGENT_MAX_CHARS: usize = 40;
/// The longest session id, in characters.
const SESSION_MAX_CHARS: usize = 200;
/// The longest model name, in characters.
const MODEL_MAX_CHARS: usize = 200;
/// The most working time one row can hold: a whole day.
const WORK_MS_MAX: i64 = 24 * 60 * 60 * 1000;
/// How long a report says the agent is working, in minutes. An add-on repeats
/// it well within this; one long command can keep it from doing so.
const WORKING_MINUTES: i64 = 10;

/// One report: the totals so far of an agent's session on a task and day.
#[derive(Debug, Clone, serde::Deserialize, schemars::JsonSchema)]
pub struct AgentWorkReport {
    /// The agent's key: lower-case letters, digits, '.', '_' or '-', 1–40
    /// characters, starting with a letter or digit, e.g. claude-code, codex.
    pub agent: String,
    /// The agent's id of the session, 1–200 characters. It must be unique
    /// across all sessions of that agent (use a UUID): two sessions sharing an
    /// id would count into the same rows.
    pub session_id: String,
    /// The day the work belongs to, as YYYY-MM-DD.
    pub day: String,
    /// The task worked on (an id from list_tasks); none for work on no task.
    pub task_id: Option<String>,
    /// The project worked on (an id from list_projects), when there is no
    /// task; a task's own project wins over it.
    pub project_id: Option<String>,
    /// The model the agent used last, e.g. claude-opus-4-5; none keeps the
    /// stored one.
    pub model: Option<String>,
    /// When the session's work on this task and day began, ISO 8601.
    pub started_at: String,
    /// When it last did something, ISO 8601.
    pub last_at: String,
    /// Its working time so far in ms, 0 to 86 400 000.
    pub work_ms: i64,
    /// Its turns so far, 0 or more.
    pub turns: i64,
    /// Input tokens so far, 0 or more.
    pub input_tokens: i64,
    /// Output tokens so far, 0 or more.
    pub output_tokens: i64,
    /// Tokens read from the prompt cache so far, 0 or more.
    pub cache_read_tokens: i64,
    /// Tokens written to the prompt cache so far, 0 or more.
    pub cache_write_tokens: i64,
    /// True in a report sent while the agent is still working: the apps show
    /// that on the task for ten minutes, or until a report without it. Repeat
    /// it every few minutes, and leave it out when the turn ends.
    #[serde(default)]
    pub working: Option<bool>,
}

/// The counters a report carries, in the order the row stores them.
const COUNTERS: [&str; 6] = [
    "work_ms",
    "turns",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
];

/// A report that passed every check, its stamps parsed.
struct Valid {
    agent: String,
    session_id: String,
    day: String,
    task_id: Option<String>,
    project_id: Option<String>,
    model: String,
    started_at: DateTime<Utc>,
    last_at: DateTime<Utc>,
    counters: [i64; 6],
    working: bool,
}

/// Records `report`: creates its row, or raises the stored one to it.
/// Answers the row's id and its working time and turns as stored now.
pub async fn record(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    report: AgentWorkReport,
) -> Result<Value, OpError> {
    let mut valid = validate(report)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    valid.project_id = owned_project(&mut tx, user, &valid).await?;
    let id = row_id(&valid);
    // a first report has no row to lock yet: two at once must not both
    // create it, the second overwriting the first's totals
    sqlx::query!(
        r#"SELECT 1 AS "locked!" FROM pg_advisory_xact_lock(hashtext($1))"#,
        id
    )
    .fetch_one(&mut *tx)
    .await?;
    let stored = lock_stored(&mut tx, user, &id).await?;
    let now = clock::now();
    let stamp = iso(now);
    // by this server's clock, which the apps' clocks follow
    let working_until = valid
        .working
        .then(|| iso(now + Duration::minutes(WORKING_MINUTES)));
    let counters = match stored {
        None => {
            writer
                .put(
                    &mut tx,
                    "agent_work",
                    &id,
                    new_row(&valid, &stamp, working_until),
                )
                .await?;
            valid.counters
        }
        Some(before) => {
            let (changes, counters) = raised(&before, &valid, working_until);
            if !changes.is_empty() {
                let mut data = changes;
                data.insert("updated_at".to_string(), json!(stamp));
                writer
                    .patch(&mut tx, "agent_work", &id, Value::Object(data))
                    .await?;
            }
            counters
        }
    };
    tx.commit().await?;
    Ok(json!({"id": id, "work_ms": counters[0], "turns": counters[1]}))
}

/// `aw:{agent}:{day}:{task_id or "-"}:{session_id}`.
fn row_id(valid: &Valid) -> String {
    format!(
        "aw:{}:{}:{}:{}",
        valid.agent,
        valid.day,
        valid.task_id.as_deref().unwrap_or("-"),
        valid.session_id
    )
}

/// The whole new row.
fn new_row(valid: &Valid, stamp: &str, working_until: Option<String>) -> Value {
    let mut data = json!({
        "agent": valid.agent,
        "session_id": valid.session_id,
        "day": valid.day,
        "task_id": valid.task_id,
        "project_id": valid.project_id,
        "model": valid.model,
        "started_at": iso(valid.started_at),
        "last_at": iso(valid.last_at),
        "working_until": working_until,
        "created_at": stamp,
        "updated_at": stamp,
        "deleted_at": null,
    });
    for (name, value) in COUNTERS.iter().zip(valid.counters) {
        data[*name] = json!(value);
    }
    data
}

/// What the row holds now.
struct Stored {
    model: String,
    started_at: String,
    last_at: String,
    working_until: Option<String>,
    counters: [i64; 6],
}

/// The user's row `id`, locked until the transaction ends; `None` when
/// there is none yet.
async fn lock_stored(
    conn: &mut PgConnection,
    user: &str,
    id: &str,
) -> Result<Option<Stored>, OpError> {
    let row = sqlx::query!(
        "SELECT model, started_at, last_at, work_ms, turns, input_tokens,
                output_tokens, cache_read_tokens, cache_write_tokens,
                working_until
         FROM agent_work WHERE id = $1 AND user_id = $2
         FOR UPDATE",
        id,
        user,
    )
    .fetch_optional(&mut *conn)
    .await?;
    Ok(row.map(|row| Stored {
        model: row.model,
        started_at: row.started_at,
        last_at: row.last_at,
        working_until: row.working_until,
        counters: [
            row.work_ms,
            row.turns,
            row.input_tokens,
            row.output_tokens,
            row.cache_read_tokens,
            row.cache_write_tokens,
        ],
    }))
}

/// The fields of `stored` that `valid` changes — each counter and `last_at`
/// the larger, `started_at` the earlier, `model` the sent one unless empty
/// — and the counters as they are afterwards. `working_until` is the sent
/// report's, unless the row already holds a later report's word on it.
fn raised(
    stored: &Stored,
    valid: &Valid,
    working_until: Option<String>,
) -> (Map<String, Value>, [i64; 6]) {
    let mut changes = Map::new();
    let mut counters = stored.counters;
    for (i, name) in COUNTERS.iter().enumerate() {
        if valid.counters[i] > counters[i] {
            counters[i] = valid.counters[i];
            changes.insert(name.to_string(), json!(counters[i]));
        }
    }
    // a stored stamp that does not parse is replaced by the sent one
    let earlier = clock::parse(&stored.started_at).is_none_or(|at| valid.started_at < at);
    if earlier {
        changes.insert("started_at".to_string(), json!(iso(valid.started_at)));
    }
    let later = clock::parse(&stored.last_at).is_none_or(|at| valid.last_at > at);
    if later {
        changes.insert("last_at".to_string(), json!(iso(valid.last_at)));
    }
    let outdated = clock::parse(&stored.last_at).is_some_and(|at| valid.last_at < at);
    if !outdated && working_until != stored.working_until {
        changes.insert("working_until".to_string(), json!(working_until));
    }
    if !valid.model.is_empty() && valid.model != stored.model {
        changes.insert("model".to_string(), json!(valid.model));
    }
    (changes, counters)
}

/// The project the row names: a task's own, else the given one. Either has
/// to be the user's and not deleted.
async fn owned_project(
    conn: &mut PgConnection,
    user: &str,
    valid: &Valid,
) -> Result<Option<String>, OpError> {
    if let Some(task) = &valid.task_id {
        let project = sqlx::query_scalar!(
            "SELECT project_id FROM tasks
             WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
            task,
            user,
        )
        .fetch_optional(&mut *conn)
        .await?;
        return project.map(Some).ok_or(OpError::NotFound("task"));
    }
    let Some(project) = &valid.project_id else {
        return Ok(None);
    };
    let found = sqlx::query_scalar!(
        "SELECT id FROM projects
         WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
        project,
        user,
    )
    .fetch_optional(&mut *conn)
    .await?;
    found.map(Some).ok_or(OpError::NotFound("project"))
}

/// Checks every argument before anything is read.
fn validate(report: AgentWorkReport) -> Result<Valid, OpError> {
    if !valid_agent(&report.agent) {
        return Err(refused(
            "agent must be 1–40 lower-case letters, digits, '.', '_' or '-', starting with a letter or digit, e.g. claude-code.",
        ));
    }
    let session_chars = report.session_id.chars().count();
    if session_chars == 0 || session_chars > SESSION_MAX_CHARS {
        return Err(refused(&format!(
            "session_id must be 1–{SESSION_MAX_CHARS} characters."
        )));
    }
    let day = date("day", &report.day)?.to_string();
    let model = report.model.unwrap_or_default().trim().to_string();
    if model.chars().count() > MODEL_MAX_CHARS {
        return Err(refused(&format!(
            "model must be at most {MODEL_MAX_CHARS} characters."
        )));
    }
    let stamp = |field: &str, s: &str| {
        clock::parse(s).ok_or_else(|| {
            refused(&format!(
                "{field} must be an ISO 8601 time, e.g. 2026-10-30T09:00:00Z."
            ))
        })
    };
    let started_at = stamp("started_at", &report.started_at)?;
    let last_at = stamp("last_at", &report.last_at)?;
    if last_at < started_at {
        return Err(refused("last_at must not be before started_at."));
    }
    if !(0..=WORK_MS_MAX).contains(&report.work_ms) {
        return Err(refused(&format!(
            "work_ms must be a whole number from 0 to {WORK_MS_MAX}."
        )));
    }
    let counters = [
        report.work_ms,
        report.turns,
        report.input_tokens,
        report.output_tokens,
        report.cache_read_tokens,
        report.cache_write_tokens,
    ];
    if counters.iter().any(|n| *n < 0) {
        return Err(refused("turns and token counts must be 0 or more."));
    }
    let given = |id: Option<String>| id.filter(|id| !id.trim().is_empty());
    Ok(Valid {
        agent: report.agent,
        session_id: report.session_id,
        day,
        task_id: given(report.task_id),
        project_id: given(report.project_id),
        model,
        started_at,
        last_at,
        counters,
        working: report.working.unwrap_or(false),
    })
}

/// `^[a-z0-9][a-z0-9._-]{0,39}$`.
fn valid_agent(agent: &str) -> bool {
    let key = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    let bytes = agent.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= AGENT_MAX_CHARS
        && key(bytes[0])
        && bytes
            .iter()
            .all(|&b| key(b) || matches!(b, b'.' | b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::valid_agent;

    #[test]
    fn an_agent_key_is_a_short_lower_case_slug() {
        for ok in ["claude-code", "codex", "a", "gpt.5_x", &"a".repeat(40)] {
            assert!(valid_agent(ok), "{ok}");
        }
        for bad in [
            "",
            "Claude Code",
            "-codex",
            ".x",
            "claude code",
            &"a".repeat(41),
        ] {
            assert!(!valid_agent(bad), "{bad}");
        }
    }
}
