# Client and project "⋯" menus on the tasks page

## Why

The header showed "Client ✎ / ● Project ✎". The pencils opened a settings page
and a dialog, but a pencil should mean "change this text here". The gear is
already the app's global settings. Client and project actions move into "⋯"
menus, placed beside the thing they act on.

## Goals

- A pencil never opens another page or a settings dialog on the tasks page.
- The client's actions live in a "⋯" menu to the right of the client's name in
  the header, where its pencil was.
- Each project's actions live in a "⋯" menu to the right of the project's
  heading in the task list.
- A real project always shows its heading, even when it is the client's only
  project or a pill has picked it. So its "⋯" is always in the same place.

## Non-goals

- No change to the client settings page or the project name/colour dialog.
- No project "⋯" on the Notes tab (notes have no project headings).
- No renaming in place (that would be the pencil's job; not asked for now).

## Approaches considered

- **A — always show the project heading** (picked by the owner): every
  project's "⋯" sits beside its heading. Costs one line above the tasks for a
  single-project client.
- **B — a single project's actions in the client's menu**: no extra line, but
  the project's actions move depending on how many projects there are.

## Design

- Header (`TasksScopeBar`): the client pencil becomes a "⋯" button. The
  "/ ● Project ✎" crumb goes away. For a project without a client (the header
  names the project itself), its pencil becomes the project "⋯" menu, and
  the list shows no second heading for it.
- Task list (`ProjectTaskGroup`): the heading shows for every real project,
  and when more than one group is listed (so "No project" still gets its
  heading beside others). A "⋯" follows the heading's name; "No project" has
  none.
- **Client menu** (agreed with the owner): Edit client (opens
  `/client/:id/edit`), New project (the existing project dialog, for this
  client), Create invoice (`/invoice/:client`), Timesheet
  (`/timesheet/:client`), a divider, Archive client. Reports and sharing are
  left out: the header has a Reports button, and sharing stays on the
  settings page.
- **Project menu** (agreed with the owner): Edit project (the existing
  name/colour dialog), New task in this project, New note in this project
  (the new-note dialog with the project set), Reports (`/reports?project=`,
  scoped to this project), a divider, Archive project.
- Archive asks for confirmation first, then uses the stores' existing
  `archive()`. If the archived project was picked, the page falls back to
  "all".
- Menus use the app's existing dropdown (`AppDropdownContent`, Reka), the
  `Ellipsis` icon, and a name that says what they act on ("Actions for
  <name>"). All words in English and German.
- The unpushed branch `fix/sole-project-in-header` is dropped.

## Left to the builder

- Exact spacing and icon size, matched to the existing heading and header.
- Phone layout: checked with `pnpm audit:phone --states`.
- Tests: the header shows the client "⋯" and no project crumb; a single
  project shows its heading with "⋯"; each menu item does what it says.
