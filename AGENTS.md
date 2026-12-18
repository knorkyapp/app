# Notes for coding agents

## Before reporting a change as done

`pnpm test`, `pnpm lint` and `pnpm build` must all pass. For changes under
`src-tauri/` or `server/`, `cargo test` in that crate must pass too.

While working, `pnpm test:changed` runs only the tests that what changed
since `origin/main` can affect. The full `pnpm test` still runs before a
change is done.

## Tests without a page

Most test time goes into building jsdom (the fake browser) for each file. A
test file that never touches a page, an element, an event or
`localStorage` starts with `// @vitest-environment node`.

## Component size

`vue/max-lines-per-block` (`.eslintrc.cjs`) caps each block of a `.vue` file:
template 150, script 200, style 150 lines, blank lines not counted. A
component that would grow past one is split first: child components for parts
of the template and their styles, composables (`src/composables/`) for logic.

No file is exempt: never add a warn-only exception for one.

## Every word the app shows is translated

All user-facing text goes through `src/i18n/index.ts`, in English and German.
Text you come across that does not — a hard-coded string, a fallback like
`?? 'Task'`, a title or aria-label — is translated in the same piece of work,
never left for later. The data layer returns data, not words: labels belong
to the screen that shows them. How: `.claude/skills/translate-on-sight/`.

## Narrow screens

The app runs on phones and in a desktop window down to 440 px. After a
layout change, run `pnpm audit:phone --states` (every page, dialog and
problem state at phone widths) and look at its screenshots. How, and the
desktop variant: `.claude/skills/responsive-check/`.

## Changelog

A change people using the desktop app would notice gets a line under
"## Unreleased" in `CHANGELOG.md`, in the same piece of work: what they
see or can do now, in plain words, not the code. It becomes the release's
text on the releases page; `pnpm release` refuses an empty section. Changes
only to the web app, the server, tests or tooling are left out.

## Logging

Log through `createLogger('<area>')` (`src/utils/log.ts`), never bare
`console.*`; ESLint's `no-console` refuses it outside tests. On the desktop
the messages also land in the app's log file, next to the Rust side's. Never
log a secret: no token, key, or whole API response.

## Buttons

Every button is a `BaseButton` (`src/components/ui/BaseButton.vue`), never a
bare `<button>`; ESLint refuses one. Pick its look with `variant`
(`primary`, `secondary` (the default), `outline`, `ghost`, `danger`), its
size with `size` (`md`, `sm`), and add `icon` for a square, icon-only
button. It is `type="button"` unless it says `type="submit"`.
`variant="plain"` draws no look: the screen styles the button itself (a list
row, a swatch). Many buttons are still `plain` from the move to BaseButton;
give one a real variant when you work on its screen.

## Keyboard and screen readers

Every action is a real `<button>` or link, never a clickable `div`, `span` or
`li` alone. A new action people use often gets a command in
`src/keymap/commands.ts`, so it is in the Ctrl+K palette and can get a
shortcut. An icon button's name says what it acts on ("Start timer for
<task>"). A change of state people cannot see (a timer, a break) is
announced through `announce()` (`src/a11y/announcer.ts`). How to audit:
`.claude/skills/accessibility/`.

## Pause or stop

Both end the running time the same way; the icon tells the user what to
expect next.

- **Pause** (two bars, "Pause timer"): the control keeps showing the task, so
  it is clear the same button resumes it. Example: the floating player on a
  phone (`FloatingPlayer.vue`).
- **Stop** (a square, "Stop timer"): the user is done working on this task for
  now. Example: stopping one timer out of several, or stopping all of them.

## The app's name is a placeholder

Never write the app's name or slug literally in code. Use `APP_NAME`,
`APP_SLUG`, `settingKey()` (`src/config/app.ts`) or `crate::identity`
(`src-tauri/src/identity.rs`); both read `src/config/app-identity.json`.
Stored or wire names that need no brand get none. See "Renaming the app" in
`docs/building.md`.

## Changing the database schema

Every schema change is a new migration; applied migrations never change, not
even their comments.

- **Server:** a new `server/migrations/NNNN_*.sql`. sqlx checksums every
  applied migration, and a server whose database ran the old text refuses to
  start.
- **Desktop:** a new `src-tauri/migrations/NNNN_*.sql`, listed in `MIGRATIONS`
  (`src-tauri/src/migrations.rs`) with `older_builds`: `CanOpen` only when it
  just adds a table, a nullable or defaulted column, or an index, so the
  previous release keeps working on the file; `Refused` otherwise. Also the
  same change in
  `src/storage/schema.sql` — the full current schema, which the web app and
  sync build from. A test fails until the two agree.

See "Schema migrations" in `docs/sync.md`.
