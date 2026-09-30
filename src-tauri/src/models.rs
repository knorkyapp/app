use serde::{Deserialize, Serialize};

// ----- Entities (returned to the frontend; camelCase) -----

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub organization_id: Option<String>,
    pub hourly_rate_cents: Option<i64>,
    pub currency: String,
    pub sort_order: i64,
    pub archived: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub hourly_rate_cents: Option<i64>,
    pub currency: String,
    pub lexware_contact_id: Option<String>,
    pub tax_type: String,
    pub tax_rate_percentage: f64,
    pub goals: Vec<ClientGoal>,
    pub archived: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientGoal {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub client_id: String,
    pub label: String,
    pub minutes: i64,
}

/// Hand-written rather than derived: `db::update_client` compares `Client.goals`
/// against the caller's baseline to decide whether to touch the goal list at
/// all, and that comparison must ignore `client_id`. What the frontend form
/// actually submits (`NewClientGoal`, via `ClientUpdate`) never carries a
/// `client_id` field, so an untouched goal deserializes with `client_id` empty
/// on the incoming side while `baseline` — a previously loaded `Client` — still
/// has the real one. Including it in the comparison would make every save that
/// carries an existing goal look "changed" and defeat the skip entirely.
impl PartialEq for ClientGoal {
    fn eq(&self, other: &Self) -> bool {
        self.id == other.id && self.label == other.label && self.minutes == other.minutes
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewClientGoal {
    /// `None` for a goal the user has just added. An existing goal sends its
    /// id back so the save updates it in place instead of recreating it.
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub label: String,
    pub minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub workspace_id: String,
    pub client_id: Option<String>,
    pub name: String,
    pub color: String,
    pub hourly_rate_cents: Option<i64>,
    pub archived: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub project_id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    pub title: String,
    pub estimate_minutes: Option<i64>,
    pub billable: bool,
    pub done: bool,
    pub notes: String,
    #[serde(default)]
    pub tag_ids: Vec<String>,
    pub sort_order: i64,
    pub hourly_rate_cents: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub color: String,
    pub archived: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTag {
    pub workspace_id: String,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedView {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub query_json: String,
    pub group_by: String,
    /// "overview" | "detailed"; validated on the TypeScript side.
    pub mode: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSavedView {
    pub workspace_id: String,
    pub name: String,
    pub query_json: String,
    pub group_by: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceExport {
    pub id: String,
    pub client_id: String,
    pub month: String,
    pub provider: String,
    pub external_id: String,
    pub total_cents: i64,
    pub currency: String,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewInvoiceExport {
    pub client_id: String,
    pub month: String,
    pub provider: String,
    pub external_id: String,
    pub total_cents: i64,
    pub currency: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskLink {
    pub task_id: String,
    pub source: String,
    pub external_id: String,
    pub identifier: String,
    pub url: String,
    pub linked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeEntry {
    pub id: String,
    pub task_id: String,
    pub note: String,
    pub start_time: String,
    pub end_time: Option<String>,
    pub duration_ms: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    /// The device banking this entry's credited duration; `None` for an entry
    /// that was never running (e.g. a manually typed, already-finished entry).
    pub owner_device_id: Option<String>,
    /// When the owner last banked. `None` alongside `owner_device_id: None`.
    pub heartbeat_at: Option<String>,
}

// ----- Input DTOs (already Zod-validated on the TS side) -----

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewClient {
    pub workspace_id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub hourly_rate_cents: Option<i64>,
    #[serde(default = "default_currency")]
    pub currency: String,
    #[serde(default)]
    pub lexware_contact_id: Option<String>,
    #[serde(default = "default_tax_type")]
    pub tax_type: String,
    #[serde(default = "default_tax_rate")]
    pub tax_rate_percentage: f64,
    #[serde(default)]
    pub goals: Vec<NewClientGoal>,
}

fn default_currency() -> String {
    "EUR".to_string()
}

fn default_tax_type() -> String {
    "net".to_string()
}

fn default_tax_rate() -> f64 {
    19.0
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWorkspace {
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub organization_id: Option<String>,
    #[serde(default)]
    pub hourly_rate_cents: Option<i64>,
    #[serde(default = "default_currency")]
    pub currency: String,
    #[serde(default)]
    pub sort_order: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProject {
    pub workspace_id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub hourly_rate_cents: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTask {
    pub project_id: String,
    pub title: String,
    #[serde(default)]
    pub estimate_minutes: Option<i64>,
    #[serde(default = "default_true")]
    pub billable: bool,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub tag_ids: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTaskLink {
    pub source: String,
    pub external_id: String,
    pub identifier: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEntry {
    pub task_id: String,
    pub start_time: String,
    pub end_time: String,
    #[serde(default)]
    pub note: String,
}

// `Clone` (not derived on the other Input DTOs) is what lets `update_entry`
// compare `patch` against `baseline` field-by-field without consuming either.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryPatch {
    pub start_time: String,
    pub end_time: Option<String>,
    pub note: String,
    #[serde(default)]
    pub task_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateRange {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFilter {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub include_done: bool,
}

// ----- Query results -----

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub kind: String, // "client" | "project" | "task"
    pub id: String,
    pub label: String,
    pub context: String,
}
