# Knorky for Claude Code

A plugin for [Claude Code](https://claude.com/claude-code) that tracks the time
you work with Claude on your Knorky account.

- **A timer above the prompt**, like the app's player: ▶ and ⏸, the task and
  its project, a clock that counts the task's share while several run, and
  Σ, the time tracked on the task in all. A **+** adds a paused task back next
  to the timers that run, so the time is split. On a break, ▶ ends it.
- **Claude tracks by itself.** When you start a piece of work, Claude finds
  the task or creates it, starts its timer and tells you in one line. It does
  not ask first. An issue in the branch name finds the task linked to it: a
  key like `ENG-123`, or a GitHub issue number (`feat/102-…`, `gh-102`).
- **One project per repository.** Claude asks once which project a
  repository's work goes to, and remembers it.
- **Timers stop with you.** When the session ends, or after 20 minutes with
  no prompt once Claude has finished, the session's timer stops. A long
  piece of work by Claude is not "no activity". When another Claude Code
  window tracks the same task, its timer keeps running.
- **Breaks only when you use them.** Claude starts a break ("I'm off to
  lunch") only while breaks are switched on in the app (Settings → Tracking,
  off at first); otherwise it stops the timers.
- **Notes from your commits.** When the plugin stops a timer, the entry's
  note lists the commits made since it started.
- **Claude's own work, kept apart.** How long Claude worked and the tokens
  it used, per day and task (see [Agent work](#agent-work)).

## Agent work

After each of Claude's turns the plugin sends the server what Claude did
in this session so far, per day and task: how long its turns took, how many
there were, the tokens they used (sub-agents' included) and the model that
wrote most. The task is the one this session tracks; with none, the
repository's project. A turn belongs to the day it ends on, in your time
zone.

This is Claude's work, not yours: it never counts toward your tracked
time, goals, earnings or invoices. The server tool that receives it,
`record_agent_work`, is the plugin's alone: when Claude tries to call it,
the plugin refuses. When a report cannot be sent, the next one carries the
totals.

## What you need

A Knorky account whose plan includes the API. The plugin connects Claude
Code to the Knorky server by itself: run `/mcp`, choose `plugin:knorky:knorky`
and sign in with your Knorky account.

If you already added Knorky as a connector on claude.ai, Claude Code uses
that one and leaves the plugin's own connection out.

### Your own server

The plugin connects to `https://api.knorky.com/mcp` unless you change its two
settings: **Server address** and **Client ID**. Your app shows both under
Settings → Account → AI & API. Claude Code asks for them when you install
the plugin, and lists them in `/config` afterwards.

A server you added yourself, with `claude mcp add` or as a connector, also
works: the plugin finds the server by its tools, whatever its name. See
[Connecting an AI assistant](../docs/ai-assistant.md).

## Install

At the prompt of Claude Code:

```
/plugin install knorky --marketplace knorkyapp/app
```

Answer `y` to add the marketplace, then choose a scope (user: every
session). From a shell:

```sh
claude plugin install knorky --marketplace knorkyapp/app
```

In the Claude desktop app: click **+** next to the prompt box, then
**Plugins**, **Add marketplace** with `knorkyapp/app`, then **Add plugin**.

## Commands

| Command                 | What it does                                                       |
| ----------------------- | ------------------------------------------------------------------ |
| `/track`                | What runs, this repository's project, and how Claude starts timers |
| `/track <task>`         | Tracks only this task: the other timers stop                       |
| `/track add <task>`     | Tracks this task too: the time is split with the running ones      |
| `/track stop`           | Stops this session's task                                          |
| `/track single`         | Claude tracks one task at a time (the default)                     |
| `/track split`          | Claude adds its tasks to the running ones                          |
| `/track project <name>` | The project this repository's time goes to                         |

A task named with `/track` is found in the project by its title, or created.
You can also just ask Claude: "track this in parallel", "stop the timer".

## What it stores

On your computer, in Claude Code's plugin storage: the project chosen for
each repository (keyed by the repository's `origin` address) and the single
or split choice; and each session's agent work per day and task (time,
turns, token counts and the models' names, never what was said), kept for
a week so a report that could not be sent goes later. In `~/.claude/plugin-sessions/knorky/`, one
small file per session naming the task it tracks, so two windows on one
task know of each other. Everything else stays on the server, which the
plugin reaches only through the server's own tools.

## Developing

```sh
claude --plugin-dir claude-plugin   # a session with this folder's plugin
claude plugin validate claude-plugin
claude plugin test claude-plugin
```

The hooks are in `hooks/register.tsx`, the state they keep in
`types/index.d.ts`, the tests in `tests/`. Once a session has loaded the
plugin, `tsc -p claude-plugin` type-checks it.
