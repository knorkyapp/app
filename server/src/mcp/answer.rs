//! How a tool answers: pretty JSON on success, a plain sentence the AI can
//! pass on (`isError: true`) on failure. Database errors are logged here and
//! never shown.

use rmcp::model::{CallToolResult, ContentBlock};
use rmcp::ErrorData as McpError;
use serde_json::Value;

use crate::ops::error::OpError;

/// A successful answer: `value` as pretty JSON text.
pub fn ok(value: Value) -> Result<CallToolResult, McpError> {
    let text = serde_json::to_string_pretty(&value)
        .map_err(|e| McpError::internal_error(format!("serializing the answer: {e}"), None))?;
    Ok(CallToolResult::success(vec![ContentBlock::text(text)]))
}

/// A tool error (`isError: true`) carrying `err`'s sentence.
pub fn fail(err: OpError) -> Result<CallToolResult, McpError> {
    if let OpError::Database(cause) = &err {
        tracing::error!(error = %cause, "mcp: a tool's database work failed");
    }
    Ok(CallToolResult::error(vec![ContentBlock::text(
        err.sentence(),
    )]))
}
