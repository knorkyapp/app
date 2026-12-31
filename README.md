# Knorky

[![CI](https://github.com/knorkyapp/app/actions/workflows/ci.yml/badge.svg)](https://github.com/knorkyapp/app/actions/workflows/ci.yml)

A local-first desktop time tracker. Your data lives in a SQLite file on your
machine. Sync between devices is optional and can be self-hosted.

Built with Tauri 2, Vue 3 and Rust.

## Download

- **Desktop app for Windows and Linux:** [knorky.com/download](https://knorky.com/download/),
  or every version with its notes on the
  [releases page](https://github.com/knorkyapp/knorky/releases).
- **Web app:** [app.knorky.com](https://app.knorky.com), with an account.

You only need the source code below to build the app yourself.

## Features

- **Timer and tasks** — start, pause and switch tasks; track more than one
  task at a time; idle detection.
- **Workspaces, clients and projects** — organise tasks in a hierarchy, with
  hourly rates per client or project.
- **Work-time goals** — weekly and daily goals, per client if you want.
- **Reports** — summary and detailed views, filters, CSV export and an
  invoice export for Lexware.
- **Issue trackers** — link tasks to Linear or GitHub issues; type `#ENG-123`
  while creating a task to look the issue up. The badge shows the issue's
  status, read back every few minutes for the open tasks in view.
- **Keyboard first** — every action has a rebindable shortcut.
- **Backups** — scheduled backups to a folder of your choice, and import from
  Super Productivity.
- **Sync (optional)** — sign in to sync across devices through a server you
  run yourself. An install that never signs in works fully offline.
- English and German.

## Getting started

You need Rust (stable), Node with pnpm, and libclang. See
[docs/building.md](docs/building.md) for the details per platform.

```sh
pnpm install
pnpm tauri dev
```

## Sync backend

The sync backend is a Rust API, a PowerSync service and Postgres, with Logto
for accounts. All of it starts with `docker compose up`.

- [docs/self-hosting.md](docs/self-hosting.md) — run it yourself
- [docs/logto-setup.md](docs/logto-setup.md) — set up sign-in
- [docs/deploy-railway.md](docs/deploy-railway.md) — deploy to Railway
- [docs/sync.md](docs/sync.md) — how sync works
- [docs/ai-assistant.md](docs/ai-assistant.md) — connect Claude to your
  tasks and timers
- [The Claude Code plugin](https://github.com/knorkyapp/knorky/tree/main/claude-plugin)
  — tracks your work with Claude, in its own public repository

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md)
for the development setup and the checks to run before you open a pull
request. To report a security problem, see [SECURITY.md](SECURITY.md).

## Author

Knorky is developed and maintained by **Daniil Tomilow**
([@dantio](https://github.com/dantio)).

## License

[AGPL-3.0-or-later](LICENSE).
