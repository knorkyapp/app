# Agent Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record how long coding agents (Claude Code first, any agent later) worked and how many tokens they used, per task and day, and show the totals per day, week and month in Reports and per task in its details, never as the person's working time.

**Architecture:** A new synced table `agent_work`, written only by the server: one row per agent, session, task (or none) and local day, holding totals so far. A new server operation `record_agent_work` (MCP tool + REST endpoint) sets a row's totals, never lowering them. The Claude Code plugin measures turns and token usage and sends the totals after each turn. The app reads the synced rows, prices the tokens from a price list in its code, and shows a card in Reports and a line in task details.

**Tech Stack:** Vue 3.5, Pinia, vue-i18n, zod 4, SQLite (Tauri desktop / web SQLite-WASM + PowerSync), Rust server (axum, sqlx, rmcp) on Postgres, PowerSync, the Claude Code plugin (`claude-plugin/`, hooks API `claude-code`).

**Spec:** `docs/superpowers/specs/2026-10-30-agent-work-design.md` (read its last section, "Calls made after the builder check": they override the earlier text).

**Precedent:** the task-fields feature added synced tables the same way. Its plan `docs/superpowers/plans/2026-10-28-task-custom-fields.md` (Tasks 2, 3, 5) and commits `303730e` (desktop), `665d2e6` (web sync), `4912025` (server) list every hand-kept table list. Follow them file by file.

## Global Constraints

- No new npm or cargo dependency.
- Agent work is never the person's working time: no query of `time_entries`, no total, goal, earning, invoice, export, MCP/REST time total, calendar or split share reads `agent_work`.
- Table `agent_work`, columns exactly: `id TEXT PK`, `agent TEXT NOT NULL`, `session_id TEXT NOT NULL`, `day TEXT NOT NULL` (YYYY-MM-DD), `task_id TEXT` (nullable), `project_id TEXT` (nullable), `model TEXT NOT NULL DEFAULT ''`, `started_at TEXT NOT NULL`, `last_at TEXT NOT NULL`, `work_ms INTEGER NOT NULL DEFAULT 0`, `turns INTEGER NOT NULL DEFAULT 0`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` (each `INTEGER NOT NULL DEFAULT 0`), `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`, `deleted_at TEXT`, `_extra TEXT` (desktop) / `user_id TEXT NOT NULL`, `server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()` (server, BIGINT for INTEGER).
- Row id, built by the server only: `aw:{agent}:{day}:{task_id or "-"}:{session_id}`.
- Migrations: desktop `src-tauri/migrations/0010_agent_work.sql` (MIGRATIONS version 10), server `server/migrations/0017_agent_work.sql`. Applied migrations never change.
- Sync protocol 7 → 8 in `server/src/routes/upload.rs`, `src-tauri/src/sync/http.rs`, `src/sync/api.ts`; `MIN_PROTOCOL` stays.
- Agent key: `^[a-z0-9][a-z0-9._-]{0,39}$` (e.g. `claude-code`, `codex`); session id 1–200 chars; `work_ms` 0–86 400 000; token counts ≥ 0.
- Prices in USD per million tokens, in `src/config/modelPrices.ts`; shown as "≈ $4.20", always called an estimate. A model not in the list: tokens shown, no price.
- Every user-facing word in English and German (`src/i18n/index.ts`, skill `.claude/skills/translate-on-sight/`). The app's name never written literally in app code.
- `.vue` block caps: template 150, script 200, style 150 non-blank lines.
- Log via `createLogger('<area>')`, never `console.*`.
- Before done: `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check`, `cargo test` + `cargo fmt --check` + `cargo clippy --all-targets -- -D warnings` in `src-tauri/` and `server/` (server tests need the compose Postgres and `DATABASE_URL`, see `server/README.md`; run with `-j 2`, memory is short), `claude plugin test claude-plugin`, `claude plugin validate claude-plugin`, `pnpm audit:phone --states --width 390 --width 360 --width 320`.
- Commits: conventional, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No `Claude-Session:` line. Never push.

## Review Focus

1. **A report sent twice, or an older one arriving after a newer one,** never lowers or doubles a row's totals. Pinned in Task 6.
2. **A model missing from the price list** shows its tokens and no price, never `NaN` or `$0.00`; a total over several models prices only what it knows and says so. Pinned in Task 1.
3. **Agent rows present** change none of the person's figures (StatsBar, week and month totals, MCP `get_time_totals`). Pinned in Tasks 6 and 8.
4. **A session that runs past midnight** puts each day's work on its own day row. Pinned in Task 7.
5. **Claude calling `record_agent_work` itself** in Claude Code is refused by the plugin. Pinned in Task 7.

---

### Task 1: Domain types, price list and sums

**Files:**

- Modify: `src/domain/types.ts` (after the time entry types)
- Create: `src/config/modelPrices.ts`
- Create: `src/utils/agentWork.ts`
- Test: `src/utils/agentWork.test.ts`

**Interfaces:**

- Produces (types.ts):
  ```ts
  export interface AgentWork {
    id: string
    agent: string
    sessionId: string
    day: string // YYYY-MM-DD
    taskId: string | null
    projectId: string | null
    model: string
    startedAt: string
    lastAt: string
    workMs: number
    turns: number
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
  }
  ```
- Produces (modelPrices.ts): `export interface ModelPrice { input: number; output: number; cacheRead: number; cacheWrite: number }` (USD per million tokens) and `export function priceOf(model: string): ModelPrice | null` — longest matching prefix in a `PRICES` table keyed by model id prefix (e.g. `claude-opus-4-5`). Fill `PRICES` from the `claude-api` skill's pricing (load it; never from memory) for every Claude model of the 4.5 and 5 families; cache write and read as the skill states them.
- Produces (agentWork.ts):

  ```ts
  export interface AgentTotals {
    workMs: number
    turns: number
    tokens: number
    costUsd: number | null
    unpricedTokens: number
  }
  export function costOf(row: AgentWork): number | null // null when priceOf(row.model) is null
  export function sumAgentWork(rows: AgentWork[]): AgentTotals
  export function byAgent(rows: AgentWork[]): Map<string, AgentTotals>
  export function agentLabel(agent: string): string // 'claude-code' → 'Claude Code', 'codex' → 'Codex', else the key
  ```

  `tokens` = all four counts. `costUsd` is the sum of the priced rows, `null` when no row is priced; `unpricedTokens` the tokens of rows without a price.

- [ ] **Step 1: Failing tests** (`agentWork.test.ts`):
  - a row of model `claude-opus-4-5-…` with 1 000 000 input tokens costs `priceOf('claude-opus-4-5').input`.
  - **Review Focus 2:** a row of model `gpt-9` → `costOf` is `null`; `sumAgentWork([priced, gpt9])` has `costUsd` = the priced row's cost and `unpricedTokens` = gpt9's tokens; `sumAgentWork([gpt9])` has `costUsd: null`.
  - `sumAgentWork([])` → all zero, `costUsd: null`.
  - `byAgent` groups `claude-code` and `codex` rows.
  - `agentLabel('claude-code')` → `'Claude Code'`; `agentLabel('cursor')` → `'cursor'`.
- [ ] **Step 2:** `pnpm vitest run src/utils/agentWork.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(agent-work): types, price list and sums`.

### Task 2: Desktop schema, migration and Rust table lists

**Files:** as precedent Task 2 / commit `303730e`: `src/storage/schema.sql`, `src-tauri/migrations/0010_agent_work.sql`, `src-tauri/src/migrations.rs`, `src-tauri/src/sync/schema.rs` (`SYNCED_TABLES`), `src-tauri/src/sync/rejections.rs` (`FOREIGN_KEYS`: `agent_work.task_id → tasks`, `agent_work.project_id → projects`), `src-tauri/src/db/reset.rs`, `src-tauri/src/test_rows.rs`, `src-tauri/src/sync/backfill.rs` test count, `src-tauri/src/db/tests/open.rs` if it counts tables.

**Interfaces:**

- Produces the DDL of Global Constraints, desktop flavour: `task_id TEXT REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED`, `project_id TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED`; `CREATE INDEX IF NOT EXISTS idx_agent_work_day ON agent_work(day)`, `CREATE INDEX IF NOT EXISTS idx_agent_work_task ON agent_work(task_id)`. Listed last in every parents-first list (after `task_field_values`), first in wipe/drop lists.

- [ ] **Step 1:** Add the DDL to `schema.sql` only; `cargo test --manifest-path src-tauri/Cargo.toml` → FAIL in the migrations/schema agreement and synced-table list tests.
- [ ] **Step 2:** Add the migration, its `MIGRATIONS` entry and every list above.
- [ ] **Step 3:** Same command → PASS; `cargo fmt --check` and clippy clean.
- [ ] **Step 4:** Commit `feat(agent-work): desktop table and migration 0010`.

### Task 3: Web sync plumbing, backups, fingerprint, rejections, protocol 8

**Files:** as precedent Task 3 / commit `665d2e6`: `src/sync/tables.ts`, `src/sync/wipe.ts`, `src/sync/__fixtures__/raw-tables.json`, `src/sync/backfill.test.ts`, `src/storage/sql/dataFingerprint.ts`, `src/storage/sql/tableDump.ts`, `src/utils/describeRejection.ts` (an `agent_work` row reads "<agent label> on <day>"), `src/components/SyncRejections.vue` if needed, `src/sync/api.ts` (`PROTOCOL = 8`), `src-tauri/src/sync/http.rs` (`PROTOCOL: u32 = 8`), `src/i18n/index.ts`.

**Interfaces:** Produces `SyncedTable` including `'agent_work'`.

- [ ] **Step 1:** Add `agent_work` to `SYNCED_TABLES`; `pnpm vitest run src/sync src/storage/sql/dataFingerprint.test.ts src/storage/sql/tableDump.test.ts` → FAIL.
- [ ] **Step 2:** `describeRejection` test case for an `agent_work` row → FAIL.
- [ ] **Step 3:** Update every file until they pass.
- [ ] **Step 4:** `pnpm vitest run src/sync src/storage src/utils` → PASS; `cargo test --manifest-path src-tauri/Cargo.toml` → PASS.
- [ ] **Step 5:** Commit `feat(agent-work): sync the table on the web and in backups; protocol 8`.

### Task 4: Repository: read agent work

**Files:** `src/storage/Repository.ts`, create `src/storage/sql/agentWork.ts`, `src/storage/sql/sqlAdapter.ts`, `src/storage/memoryAdapter.ts` (plus a test seam `seedAgentWork(rows: AgentWork[])` in the memory adapter / `src/storage/sql/testing/testRepository.ts`, following how other test seams are exposed), `src/storage/sql/tasks.ts` (a task's permanent delete also deletes its `agent_work` rows), `src/storage/repository.contract.ts`.

**Interfaces:**

- Consumes: Task 1 `AgentWork`; Task 2 DDL.
- Produces (Repository):

  ```ts
  listAgentWork(fromDay: string, toDay: string): Promise<AgentWork[]> // non-deleted, day BETWEEN fromDay AND toDay (inclusive), ORDER BY day, agent
  listAgentWorkForTask(taskId: string): Promise<AgentWork[]>          // non-deleted rows of the task, any day
  ```

  The app never writes `agent_work` (no create/update methods).

- [ ] **Step 1: Contract tests** (both adapters): rows on 2026-10-29, -30, -31 → `listAgentWork('2026-10-30','2026-10-31')` returns the last two; a soft-deleted row is left out; `listAgentWorkForTask` returns only that task's rows; permanently deleting the task removes its rows.
- [ ] **Step 2:** `pnpm vitest run src/storage` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5:** Commit `feat(agent-work): read agent work from storage`.

### Task 5: Server: table, lists, protocol 8, sync config, docs

**Files:** as precedent Task 5 / commit `4912025`: `server/migrations/0017_agent_work.sql` (columns of Global Constraints, `CREATE INDEX ON agent_work (user_id)`, `ALTER PUBLICATION powersync ADD TABLE agent_work;`), `server/src/schema.rs`, `server/src/apply/parents.rs`, `server/src/apply/cascade.rs` (a deleted task's `agent_work` rows are NOT soft-deleted with it: the owner's history stays; only `parents()` lists them), `server/src/capabilities/scope.rs`, `server/src/capabilities/enforce.rs` (`agent_work` is not in `LIMITED_TABLES`), `server/src/routes/upload.rs` (`PROTOCOL_VERSION = "8"`), `server/src/routes/status.rs` (comments), `docker/powersync/sync-config.yaml`, `server/tests/schema_consistency.rs` (protocol 8 and the new fingerprint the test reports), `server/tests/status.rs`, `server/tests/upload_protocol.rs`, `server/tests/common/upload.rs`, `docs/sync.md` (table count and list, protocol 8).

- [ ] **Step 1:** Migration only; `cargo test --test schema_consistency` → FAIL.
- [ ] **Step 2:** Update every file; take the fingerprint the test reports.
- [ ] **Step 3:** `cargo test -j 2` → PASS; fmt and clippy clean.
- [ ] **Step 4:** Commit `feat(agent-work): the server syncs agent work; protocol 8`.

### Task 6: Server: record_agent_work (MCP tool and REST)

**Files:** create `server/src/ops/agent_work.rs` (+ `mod` line in `server/src/ops/mod.rs`), `server/src/mcp/server.rs` (tool), the REST route (`server/src/rest/writes.rs` and the table in `server/src/rest/table.rs`: `POST /agent-work`), tests `server/tests/mcp_agent_work.rs` and one case in the REST write tests, docs `docs/ai-assistant.md` (one paragraph: what the tool is for, that it is for add-ons) and `docs/rest-api.md` (the endpoint).

**Interfaces:**

- Produces (ops):
  ```rust
  pub struct AgentWorkReport { pub agent: String, pub session_id: String, pub day: String,
      pub task_id: Option<String>, pub project_id: Option<String>, pub model: Option<String>,
      pub started_at: String, pub last_at: String, pub work_ms: i64, pub turns: i64,
      pub input_tokens: i64, pub output_tokens: i64, pub cache_read_tokens: i64, pub cache_write_tokens: i64 }
  pub async fn record(pool: &PgPool, user: &str, channel: Channel, report: AgentWorkReport) -> Result<Value, OpError>
  ```
  Validates per Global Constraints (`day` a real date; `task_id`/`project_id`, when given, the user's own, not deleted; a task's project wins over a given `project_id`). Upserts the row with id `aw:{agent}:{day}:{task_id|-}:{session_id}` through the same writer the other ops use, so PowerSync and the change log see it. Each counter and `last_at` becomes `GREATEST(stored, sent)`; `started_at` the earlier; `model` the sent one when not empty. Answers `{"id": …, "work_ms": …, "turns": …}`.
- MCP tool `record_agent_work`, same arguments, description: "For a coding agent's add-on only: records the totals so far of the agent's own session on a task and day. Never call it because the user asks; it does not track the user's time." Annotations: not read-only, idempotent. Paid-plan and rate-limit rules as the other write tools.
- REST `POST /agent-work`, same body, `Channel::Api`.

- [ ] **Step 1: Failing tests** (`mcp_agent_work.rs`):
  - a report creates the row with exactly the sent totals and the derived id.
  - **Review Focus 1:** the same report twice → totals unchanged; then a report with lower `work_ms` and higher `output_tokens` → `work_ms` stays, `output_tokens` rises.
  - two days or two tasks of one session → two rows.
  - a `task_id` of another user → refused, nothing written; `agent` `"Claude Code"` → refused.
  - **Review Focus 3:** after recording 2 h of agent work, `get_time_totals` for that day is unchanged.
  - REST: the same body to `POST /agent-work` with an API key creates the row.
- [ ] **Step 2:** `cargo test -j 2 --test mcp_agent_work` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `cargo test -j 2` → PASS; fmt, clippy clean; `cargo sqlx prepare` if the project keeps `.sqlx` data for new queries (see `server/README.md`).
- [ ] **Step 5:** Commit `feat(agent-work): record a coding agent's work through MCP and REST`.

### Task 7: Claude Code plugin: measure and send

**Files:** create `claude-plugin/hooks/agentWork.ts`; modify `claude-plugin/hooks/register.tsx`, `claude-plugin/types/index.d.ts` (only if a new state value is needed), `claude-plugin/tests/register.test.tsx` (or a new `agentWork.test.tsx`), `claude-plugin/README.md` ("What it stores", "Agent work"), `claude-plugin/.claude-plugin/plugin.json` version 0.3.0.

**Interfaces:**

- Consumes: Task 6's tool `record_agent_work` on the server the plugin found; `call($, tool, args)` from `hooks/server.ts`; the session task and project the plugin keeps.
- Produces (agentWork.ts, functions taking `$` declared at top level, atoms declared in each file that reads them — the validator's rules):
  - `addStep($, model: string, usage: { input_tokens; output_tokens; cache_read_input_tokens; cache_creation_input_tokens })` — from every `turn.step` result with usage (sub-agents' too), added to the current row.
  - `endTurn($, durationMs: number)` — main conversation only (`e.agentId === undefined`): adds the time and one turn, then sends the current row's totals with `record_agent_work` (agent `claude-code`, `session_id` from `$.session.id()`, `day` the local date of the turn's end, the session task or, without one, the repository's project). A failed send is logged and left: the next send carries the totals.
  - Rows kept in `$.store` under `work:{sessionId}:{day}:{taskId|-}` so a reload loses nothing; `model` = the model with the most output tokens in the row.
- `tool.describe` for `*__record_agent_work` → `isDeferred: true`; a `tool.call` hook refuses the model's own call of it with `{ deny: 'This tool is for the plugin only.' }`.

- [ ] **Step 1: Failing tests:**
  - a turn with two steps (input 100/200, output 10/20) of 3 000 ms → one `record_agent_work` call with `work_ms: 3000, turns: 1, input_tokens: 300, output_tokens: 30`, the task id and today's day.
  - a second turn → the call carries the sums of both turns.
  - a sub-agent's step (`agentId` set) adds tokens; its `turn.complete` adds no time.
  - **Review Focus 4:** a turn ending at 23:59 and one at 00:01 (mock clock) → two calls with different `day` values, each with only its own turn.
  - **Review Focus 5:** `$.tool.call` of `mcp__<server>__record_agent_work` by the model is denied.
  - a failed send (server answers an error) → the next turn's send carries both turns.
- [ ] **Step 2:** `claude plugin test claude-plugin` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `claude plugin test claude-plugin` → PASS; `claude plugin validate claude-plugin` passes; type check with the scratchpad tsconfig (`hooks` and `types` included).
- [ ] **Step 5:** Commit `feat(claude-plugin): send Claude Code's work time and tokens`.

### Task 8: App: Reports card and task details line

**Files:** create `src/composables/useAgentWork.ts`, `src/components/reports/AgentWorkCard.vue` (+ test), `src/components/task/TaskAgentWork.vue` (+ test); modify `src/components/reports/ReportsOverview.vue` (the card after the activity card), `src/components/TaskDetails.vue` (one `<TaskAgentWork :task-id>` in the details list), `src/i18n/index.ts`; reload on sync the way the task-fields store does.

**Interfaces:**

- Consumes: Task 1 `sumAgentWork`, `byAgent`, `agentLabel`, `costOf`; Task 4 `listAgentWork`, `listAgentWorkForTask`.
- `useAgentWork(scope)` → `{ today: AgentTotals, week: AgentTotals, month: AgentTotals, agents: Map<string, AgentTotals> /* month */ , hasAny: boolean }`, rows filtered to the report scope (workspace / client / project via the row's task or project; a row with neither counts only with no scope chosen). Week start and month as the StatsBar uses them.
- `AgentWorkCard`: title "Coding agents" / "Coding-Agenten"; three columns Today / This week / This month, each time (h:mm), tokens (compact, "2.1 M") and "≈ $4.20"; under them one line per agent for the month; a note "Not your working time. Prices are estimates from list prices; a subscription is not charged per token." in both languages. Hidden when `hasAny` is false.
- `TaskAgentWork`: one line "Claude Code: 1:40 · 2.1 M tokens · ≈ $4.20" per agent with rows on the task; nothing when none.

- [ ] **Step 1: Failing tests:**
  - card with seeded rows today, earlier this week and earlier this month → the three columns show the right sums; prices with "≈".
  - **Review Focus 3:** `ReportsOverview` with agent rows seeded shows the same StatsBar figures as without them.
  - a row of an unknown model → tokens, no price.
  - card hidden without rows; `TaskAgentWork` empty without rows, one line per agent with rows.
  - German labels render (one assertion in German locale).
- [ ] **Step 2:** `pnpm vitest run src/components/reports src/components/task src/composables` → FAIL.
- [ ] **Step 3:** Implement within the block caps.
- [ ] **Step 4:** Same → PASS; `pnpm lint`.
- [ ] **Step 5:** Commit `feat(agent-work): coding agents' time and tokens in Reports and task details`.

### Task 9: Demo data, changelog, feature list, phone audit, full checks

**Files:** `src/dev/demoData.ts` (a few agent rows so the card shows in demo and the audit), `CHANGELOG.md` (Unreleased line: what people see), `scripts/responsive/states.mjs` only if the card needs a state to appear; the private feature list per the personal skill `app-feature-list` (funkotron branch, never pushed, never named in this repo).

- [ ] **Step 1:** Demo rows; changelog line.
- [ ] **Step 2:** `pnpm audit:phone --states --width 390 --width 360 --width 320` with `pnpm exec vite` running; look at the Reports screenshots at 320 px.
- [ ] **Step 3:** Every check in Global Constraints → all pass.
- [ ] **Step 4:** Feature list in funkotron on branch `docs/features-agent-work`.
- [ ] **Step 5:** Commit `feat(agent-work): demo data and changelog`.
