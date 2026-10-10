//! How a tool answers: pretty JSON on success, a plain sentence the AI can
//! pass on (`isError: true`) on failure. Database errors are logged here and
//! never shown.

use rmcp::model::{CallToolResult, ContentBlock};
use rmcp::ErrorData as McpError;
use serde_json::Value;

/// Why a tool did not do what was asked.
#[derive(Debug)]
pub enum ToolError {
    /// No row of this kind with that id in the caller's account (a row of
    /// another user reads exactly the same).
    NotFound(&'static str),
    /// Refused, with the sentence to show as given.
    Refused(String),
    /// The database failed; logged, shown as a generic sentence.
    Database(sqlx::Error),
}

impl From<sqlx::Error> for ToolError {
    fn from(err: sqlx::Error) -> Self {
        ToolError::Database(err)
    }
}

impl ToolError {
    /// The sentence the AI sees.
    pub fn sentence(&self) -> String {
        match self {
            ToolError::NotFound(thing) => format!("No {thing} with that id in your account."),
            ToolError::Refused(sentence) => sentence.clone(),
            ToolError::Database(_) => "Could not complete that; please try again.".to_string(),
        }
    }
}

/// A successful answer: `value` as pretty JSON text.
pub fn ok(value: Value) -> Result<CallToolResult, McpError> {
    let text = serde_json::to_string_pretty(&value)
        .map_err(|e| McpError::internal_error(format!("serializing the answer: {e}"), None))?;
    Ok(CallToolResult::success(vec![ContentBlock::text(text)]))
}

/// A tool error (`isError: true`) carrying `err`'s sentence.
pub fn fail(err: ToolError) -> Result<CallToolResult, McpError> {
    if let ToolError::Database(cause) = &err {
        tracing::error!(error = %cause, "mcp: a tool's database work failed");
    }
    Ok(CallToolResult::error(vec![ContentBlock::text(
        err.sentence(),
    )]))
}

#[cfg(test)]
mod tests {
    use super::ToolError;

    #[test]
    fn each_error_reads_as_a_plain_sentence() {
        assert_eq!(
            ToolError::NotFound("task").sentence(),
            "No task with that id in your account."
        );
        assert_eq!(ToolError::Refused("Nope.".to_string()).sentence(), "Nope.");
        assert_eq!(
            ToolError::Database(sqlx::Error::PoolTimedOut).sentence(),
            "Could not complete that; please try again."
        );
    }
}
