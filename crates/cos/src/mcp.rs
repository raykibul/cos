//! `cos mcp --agent <id>`: the MCP server `cos` of a project's Chief of
//! Staff. Claude starts it over stdio (from the agent's `--mcp-config`), and
//! it forwards every tool call to the daemon on the socket as that agent, so
//! the daemon knows who is calling. The daemon does the work and the checks;
//! this side only holds the tool list, whose descriptions and schemas are
//! what the chief sees. See "Staff MCP tools" in `docs/chief-of-staff.md`.
//!
//! Built on the official `rmcp` crate. Logging goes to stderr only, since
//! stdout carries the protocol.

use std::process::ExitCode;
use std::sync::Arc;

use anyhow::Context;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool, ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::{Map, Value, json};

use crate::client::Client;
use crate::home::CosHome;

#[derive(clap::Args)]
pub(crate) struct McpArgs {
    /// The Chief of Staff agent this server speaks for.
    #[arg(long)]
    agent: i64,
}

const INSTRUCTIONS: &str = "Tools for a project's Chief of Staff in cos: list and create workspaces, start agents \
in them, talk to them, read what they said, stop them, remove the sessions and workspaces that are done with, and \
keep your brief and memory notes. Every call acts on your own project only.";

pub(crate) async fn run(home: &CosHome, args: McpArgs) -> anyhow::Result<ExitCode> {
    let bridge = Bridge {
        client: Arc::new(Client::new(home.socket())),
        agent: args.agent,
    };
    let service = bridge
        .serve(rmcp::transport::stdio())
        .await
        .context("the MCP client didn't initialize")?;
    service.waiting().await?;
    Ok(ExitCode::SUCCESS)
}

/// Forwards tool calls to the daemon as one agent.
#[derive(Clone)]
pub(crate) struct Bridge {
    pub client: Arc<Client>,
    pub agent: i64,
}

impl Bridge {
    /// Runs one tool and returns the text for the chief, or an error the
    /// chief should read.
    pub(crate) async fn call(&self, name: &str, arguments: Value) -> anyhow::Result<String> {
        self.client.staff_tool(self.agent, name, &arguments).await
    }
}

impl ServerHandler for Bridge {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("cos", env!("CARGO_PKG_VERSION")))
            .with_instructions(INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let name = request.name.as_ref();
        if !tools().iter().any(|tool| tool.name == name) {
            return Err(ErrorData::invalid_params(
                format!("there is no tool {name}"),
                None,
            ));
        }
        let arguments = Value::Object(request.arguments.unwrap_or_default());
        let result = match self.call(name, arguments).await {
            Ok(text) => CallToolResult::success(vec![ContentBlock::text(text)]),
            Err(error) => CallToolResult::error(vec![ContentBlock::text(format!("{error:#}"))]),
        };
        Ok(result.into())
    }
}

/// The tools the chief isn't allowed ahead of time: each call asks the user,
/// like any permission request.
pub(crate) const ASK_TOOLS: [&str; 1] = ["workspace_discard"];

/// The Chief of Staff's tools. The descriptions are its manual.
pub(crate) fn tools() -> Vec<Tool> {
    let base = json!({"type": "string", "enum": ["origin", "head"], "description": "What it starts from: \"origin\" (the freshly fetched base branch) or \"head\" (the main checkout's HEAD, with unpushed commits). Defaults to origin when the project has one."});
    let new_workspace = json!({
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "What to call it. Optional: it is named after a city either way."},
            "from": base
        },
        "additionalProperties": false
    });
    let attachments = json!({
        "type": "array",
        "items": {"type": "string"},
        "description": "Files the user attached to a message to you (the paths under \"Attached files\"), to hand \
                        to the agent: cos copies them into its workspace and names them in its message."
    });
    vec![
        tool(
            "workspaces_list",
            "List this project's workspaces (id, title, city, branch, path) and the agents in each: id, title, state, \
             model, spawned_by (your agent id if you started it), report (true: its news comes to you) and the start \
             of its last message. A state of waiting_approval, needs_trust or needs_login means it waits for the user.",
            json!({"type": "object", "properties": {}, "additionalProperties": false}),
            true,
        ),
        tool(
            "workspace_create",
            "Create a workspace: a new git worktree of the project on its own branch. Returns it, with its id. You \
             can also create one while starting an agent (agent_spawn with new_workspace).",
            new_workspace.clone(),
            false,
        ),
        tool(
            "agent_spawn",
            "Start a Claude agent on a job. Give exactly one of workspace_id (an existing workspace) or new_workspace. \
             The prompt is all it knows, so make it complete: what to do, where, and how to know it's done. It sends \
             you no news unless you set report to true: check on it yourself with workspaces_list (its state) and \
             agent_read (its last message). Returns {agent_id, workspace_id}.",
            json!({
                "type": "object",
                "properties": {
                    "prompt": {"type": "string", "description": "The job, complete enough to do without asking."},
                    "workspace_id": {"type": "integer"},
                    "new_workspace": new_workspace,
                    "title": {"type": "string", "description": "A short name for the agent; defaults to the start of the prompt."},
                    "model": {"type": "string", "description": "A Claude model such as \"sonnet\"; defaults to Claude's default."},
                    "permission_mode": {"type": "string", "enum": ["default", "acceptEdits", "plan", "bypassPermissions"]},
                    "attachments": attachments.clone(),
                    "report": {"type": "boolean", "description": "Whether its news (each finished turn, its exit, \
                        waiting on the user) comes to you and wakes you. Defaults to false. Set true for a long job \
                        you must follow up on, or one whose approvals you should notice."}
                },
                "required": ["prompt"],
                "additionalProperties": false
            }),
            false,
        ),
        tool(
            "agent_send",
            "Type a message into an agent, e.g. a follow-up job, an answer or a correction. A stopped agent is resumed \
             first.",
            json!({
                "type": "object",
                "properties": {
                    "agent_id": {"type": "integer"},
                    "message": {"type": "string"},
                    "attachments": attachments,
                    "report": {"type": "boolean", "description": "Change whether it reports to you, from this message \
                        on. Leave it out to keep it as it is."}
                },
                "required": ["agent_id", "message"],
                "additionalProperties": false
            }),
            false,
        ),
        tool(
            "agent_read",
            "Read an agent's state and its full last message, and its terminal screen if you ask for it.",
            json!({
                "type": "object",
                "properties": {"agent_id": {"type": "integer"}, "screen": {"type": "boolean", "description": "Also return the terminal's text."}},
                "required": ["agent_id"],
                "additionalProperties": false
            }),
            true,
        ),
        tool(
            "agent_stop",
            "Stop an agent. Its workspace and branch stay; agent_send resumes it later.",
            json!({
                "type": "object",
                "properties": {"agent_id": {"type": "integer"}},
                "required": ["agent_id"],
                "additionalProperties": false
            }),
            false,
        ),
        removal(
            "agent_remove",
            "Remove a stopped agent's session: cos forgets it and its terminal. Its workspace, branch and Claude's \
             own session history stay. Refused while the agent runs: stop it first (agent_stop) and wait until its \
             state is exited. For sessions that are done with; ask the user before removing one you didn't start.",
            json!({
                "type": "object",
                "properties": {"agent_id": {"type": "integer"}},
                "required": ["agent_id"],
                "additionalProperties": false
            }),
        ),
        removal(
            "workspace_remove",
            "Remove a workspace: its folder (the git worktree) is deleted and the sessions in it are forgotten. Its \
             branch is kept, so no commit is lost. Refused while an agent runs in it (stop it first), and refused if \
             the folder has uncommitted changes: have them committed, or use workspace_discard if they should go. \
             For workspaces whose work is merged or abandoned; ask the user before removing one you didn't create.",
            json!({
                "type": "object",
                "properties": {"workspace_id": {"type": "integer"}},
                "required": ["workspace_id"],
                "additionalProperties": false
            }),
        ),
        removal(
            "workspace_discard",
            "Remove a workspace even though its folder has uncommitted changes: they are deleted with it, untracked \
             files included, and can't be brought back. Its branch and commits are kept. Refused while an agent \
             runs in it. The user is asked to approve every call, so first tell them which workspace and what would \
             be lost. Use workspace_remove when there is nothing uncommitted.",
            json!({
                "type": "object",
                "properties": {"workspace_id": {"type": "integer"}},
                "required": ["workspace_id"],
                "additionalProperties": false
            }),
        ),
        tool(
            "brief_update",
            "Save your brief, replacing the old one: what you're working on now, for whom, and what's open. At most \
             4 KiB. It is appended to your instructions whenever you restart. Keep lasting knowledge in memory notes \
             instead.",
            json!({
                "type": "object",
                "properties": {"brief": {"type": "string"}},
                "required": ["brief"],
                "additionalProperties": false
            }),
            false,
        ),
        tool(
            "memory_list",
            "List your memory notes: name, description, size and when each last changed. Your instructions already \
             list the notes as of your start.",
            json!({"type": "object", "properties": {}, "additionalProperties": false}),
            true,
        ),
        tool(
            "memory_read",
            "Read one of your memory notes in full: its description, when it last changed, and its body.",
            json!({
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
                "additionalProperties": false
            }),
            true,
        ),
        tool(
            "memory_write",
            "Save a memory note, or replace the one with that name. A note holds one subject that stays true: what \
             the user prefers, a decision and why, how something in the project works, where something is. Its name \
             and description are listed in your instructions on every start, so make the description say when the \
             note is worth reading. At most 50 notes of 8 KiB each.",
            json!({
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Lowercase letters, digits and dashes, such as \"release-process\"."},
                    "description": {"type": "string", "description": "One line, at most 200 characters."},
                    "body": {"type": "string", "description": "The note, in markdown. At most 8 KiB."}
                },
                "required": ["name", "description", "body"],
                "additionalProperties": false
            }),
            false,
        ),
        tool(
            "memory_delete",
            "Delete a memory note that is wrong or no longer useful.",
            json!({
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
                "additionalProperties": false
            }),
            false,
        ),
    ]
}

/// A tool that deletes something of the user's project.
fn removal(name: &'static str, description: &'static str, schema: Value) -> Tool {
    let mut tool = tool(name, description, schema, false);
    tool.annotations = tool.annotations.map(|annotations| annotations.destructive(true));
    tool
}

fn tool(name: &'static str, description: &'static str, schema: Value, read_only: bool) -> Tool {
    let Value::Object(schema) = schema else {
        unreachable!("tool schemas are objects")
    };
    let schema: Map<String, Value> = schema;
    let mut tool = Tool::new(name, description, Arc::new(schema));
    tool.annotations = Some(
        ToolAnnotations::new()
            .read_only(read_only)
            .destructive(false)
            .open_world(false),
    );
    tool
}

#[cfg(test)]
mod tests;
