# Agent work: how long coding agents worked, and what it cost

Date: 2026-10-30. Status: design, approved by nobody yet.

## Why

The owner works with Claude Code. Often Claude works on its own for a long
stretch while the owner switches to another task; the app then splits the
owner's time between the running timers, and that works well and stays as
it is.

What is missing: how long the agent itself worked, without the owner, and
how many tokens it used. That is for the owner's own insight, never for the
client. Today nothing in the app records it.

## Goals

- Record each coding agent's working time and tokens, against the task the
  agent's session was tracking (or none).
- Show totals per day, week and month in the app, and per task in a task's
  details.
- Show an estimated price for the tokens, labelled as an estimate.
- Generic: Claude Code first, but the data and the way in work for any
  agent (Codex, Gemini CLI, Cursor, …) without changes to the model.

## Non-goals

- No calendar lane, no per-stretch view: totals are enough.
- No add-on for any agent but Claude Code now. The way in must be ready for
  them; the add-ons come when someone needs one.
- No chats on claude.ai or the phone: only agent sessions with an add-on.
- No editing of agent work rows in the app.

## Anti-goals (a failure even if it works)

- Agent time counted as the owner's working time anywhere: day or week
  totals, work goals, the month close, earnings, invoices, exports of time
  entries, the MCP or REST time totals.
- Agent time taking a share of split time from the owner's running timers.
- An agent's time or price on anything a client sees.

## Decisions

### Its own table, never time entries

Agent work goes into a new synced table. It is not a time entry, not a
timer, and not in a "Claude" workspace: every sum of `time_entries` stays as
it is, so agent time cannot leak into the owner's hours by a missed filter.
Owner's decision, after weighing a "not billable" entry flag and a separate
workspace.

### What one row is

One row per agent session and task: the session's work on that task so far.
A new turn adds to it. Roughly:

- `id`, the user, `task_id` (nullable: work before any task was chosen)
- `agent`: a free text key, e.g. `claude-code`, `codex` (not an enum, so a
  new agent needs no migration)
- `session_id`: the agent's own session id; with `agent` and `task_id` the
  key that is upserted
- `model`: the model that did most of the work (or the last one); the
  per-model token split, if kept, is the builder's call (see below)
- `started_at`, `last_at`: first and latest turn
- `work_ms`: the sum of the turns' durations
- `turns`: how many turns
- `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`
- the usual `created_at`, `updated_at`, `deleted_at`, `_extra`

The task can change mid-session: work after the change goes to a new row.

### What is measured (Claude Code)

- **Work time:** a turn runs from the prompt until the agent stops and waits
  for the person. Its length is the duration Claude Code reports at the end
  of the turn (`turn.complete`'s `durationMs`). Sub-agents work inside the
  turn and are counted with it.
- **Tokens and model:** each model request's usage, as Claude Code reports it
  after each step (`turn.step`'s `usage`), sub-agents' steps included.
- **Task:** the task the plugin's session tracks when the turn ends.

### How it gets in

- The server gets one write operation, "record agent work", shared by a new
  MCP tool and a REST endpoint, like the other operations. It takes the
  agent, session id, task, model, the turn's duration and tokens, and adds
  them to the row (creating it).
- It must be safe to send twice: each report carries an id (the turn's id)
  and a repeated id adds nothing.
- The Claude Code plugin sends after each turn, in the background; a failed
  send is retried with the next turn, never blocking the session.
- Other agents later: a small script per agent that reads its session logs,
  or its after-turn hook, and calls the same endpoint.

### The price estimate

- Worked out on the server from a price list per model: input, output, cache
  read and cache write rates. The list is kept in the server (code or
  config), updated when prices change.
- Not stored on the row: computed when read, so a price change re-prices old
  work. A model missing from the list shows tokens without a price.
- Shown with "≈" and the word estimate; subscriptions do not charge per
  token, and the app says so where the price is explained.
- Currency: the list's own (USD); no conversion.

### What the person sees

- **Task details:** one line, e.g. "Claude Code: 1:40 · 2.1 M tokens ·
  ≈ $4.20", summed over all agents' rows of the task, per agent when
  several.
- **Reports:** a section for agent work with totals per day, week and month
  (following the period the report shows), per agent, and per project and
  task, clearly marked as not the owner's working time.
- Desktop and web; phone layout must fit (AGENTS.md: narrow screens).

## Constraints

- AGENTS.md applies in full: every schema change is a new migration on the
  server and the desktop, plus `schema.sql`; all words in English and
  German; `createLogger`; component block size caps; changelog line; never
  the app's name literally in app code.
- Sync: a new table follows the existing synced tables (PowerSync rules,
  server allow-list, protocol bump with additive changes only; see
  `docs/sync.md`, "Schema migrations" and "Version skew").
- The MCP tool and REST endpoint follow the API plan rules the other tools
  follow (paid plan, rate limit).
- Signed-out installs never call the server; agent work exists only for
  signed-in accounts (the plugin talks to the server anyway).

## Left to the builder

- Table and column names, and whether tokens per model are kept on separate
  rows (`model` in the key) or only the main model is named.
- Where in Reports the section sits and how it looks, within the app's
  existing report components.
- How the price list is stored and its first contents.
- How the plugin batches and retries sends.

## Calls made after the builder check (the owner was away; check these)

A reviewer read this design and asked five questions only the owner could
answer. The owner had said "start implementing" and gone to sleep, so these
are Claude's calls, to be checked:

1. **The price is worked out in the app, not on the server.** Agent work is
   a synced table, so totals show offline and on the web like everything
   else. The price list is a file in the app's code (per model: input,
   output, cache read, cache write, USD per million tokens), updated with app
   releases. This replaces "worked out on the server" above. No MCP or REST
   read tool for agent work now.
2. **One row per agent session, task and local day.** The day (YYYY-MM-DD,
   in the time zone of the machine the agent runs on) is part of the key, so
   a session resumed next week, or one that crosses midnight, puts each
   day's work on its own day.
3. **The write is an MCP tool, listed like the others.** The plugin reaches
   the server only through its MCP connection. The tool's description says
   it is for an agent's add-on to report its own session, never to be called
   on the user's request; the plugin hides it from Claude's own tool list in
   Claude Code. A model on claude.ai can still see it: accepted.
4. **Work time is the main conversation's turns only.** Background agents
   that run on after a turn ends are not counted in the time (time stays at
   most wall-clock time); their tokens are, and arrive with the next report.
5. **Work with no task carries the project.** A row has an optional
   `project_id`: the repository's remembered project when no task is
   tracked, so reports can still put it under a project.
