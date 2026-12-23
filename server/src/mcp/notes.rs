//! The MCP tools for notes: list, read, create, change, add to and delete
//! them. A tool set of its own beside `server.rs`'s and `catalog.rs`'s, joined into
//! one in [`Tools::all_tools`].
//!
//! An encrypted note's text never reaches the server readable: these tools
//! show and change its title, day and place, never its text.

use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{tool, tool_router, ErrorData as McpError, RoleServer};

use super::server::{respond, Tools};
use crate::ops::args::*;
use crate::ops::channel::Channel;
use crate::ops::notes;

#[tool_router(router = notes_router, vis = "pub(crate)")]
impl Tools {
    #[tool(
        description = "List the user's notes, newest day first, without their text: id, title, type (normal or encrypted), note_date, client, project. Filter by client_id, project_id, a day range (from, to) or search text. Read one note's text with get_note.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn list_notes(
        &self,
        Parameters(args): Parameters<ListNotes>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(notes::list(&self.pool, &user, args).await)
    }

    #[tool(
        description = "One note as list_notes lists it, with its Markdown text and text_rev, the version of that text (send it as base_rev to update_note). An encrypted note is sealed with its own password, which only the user's devices know: its text is null and why_no_text says so. Ask the user to open it in the app instead.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn get_note(
        &self,
        Parameters(args): Parameters<GetNote>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(notes::get(&self.pool, &user, args).await)
    }

    #[tool(
        description = "Create a note: a title, its Markdown text and the day it is about (note_date), optionally on a client or a project. Notes made here are never encrypted; an encrypted note can only be made in the app.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_note(
        &self,
        Parameters(args): Parameters<CreateNote>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = notes::create(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Change a note's title, text, day or place (client or project). New text replaces the old (to only add to the end, use append_to_note): read the note with get_note first and send the whole text with base_rev, its text_rev; if the note changed since, the change is refused and you read it again. An encrypted note's text cannot be changed here; its title, day and place can.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn update_note(
        &self,
        Parameters(args): Parameters<UpdateNote>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = notes::update(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Add Markdown to the end of a note, on a new line: a log entry, a list item, a paragraph. Send only the new part; the text already there stays as it is, so there is no need to read the note first. Each call adds the text again. An encrypted note is refused.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn append_to_note(
        &self,
        Parameters(args): Parameters<AppendNote>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = notes::append(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Delete a note for good, in every app, as deleting it in the app does. Confirm with the user first. An encrypted note is refused: it can only be deleted in the app.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn delete_note(
        &self,
        Parameters(args): Parameters<DeleteNote>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = notes::delete(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args,
        )
        .await;
        respond(outcome)
    }
}
