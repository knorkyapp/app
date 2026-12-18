---
name: responsive-check
description: Use after changing layout, CSS, or the text of a bar, button or label in this app, after adding a page, dialog or status, and before reporting phone-layout work as done. Runs the responsive audit (pnpm audit:phone) on the web app at phone widths and, for desktop changes, on the running desktop app in a narrow window, then checks the screenshots by eye.
---

# Responsive check

The app runs on phones (360 to 390 px, the phone layout is up to 640 px) and
in a desktop window that can be 440 px narrow. A change that looks right
on a wide screen can break there. Check it there before calling it done.

## Run the audit

```sh
pnpm exec vite                         # in another terminal (port 1420)
pnpm audit:phone --states --width 390 --width 360 --width 320 --shots <scratch folder>
```

- Every page, on the demo data, signed out. With `--states`, also the
  dialogs and problem states listed in `scripts/responsive/states.mjs`, and
  the desktop-only invoice form (`scripts/responsive/invoice.mjs`): a
  separate browser fakes the desktop and a Lexware key there, with every
  request off this computer blocked.
- `BAD` lines name what is wrong:
  - a page that scrolls sideways, or a box wider than the screen;
  - two controls on top of each other in the title bar, the status bar, a
    setting row or a row of buttons (`.actions`);
  - a control that sticks out of such a row;
  - a label whose text spills out of its box.
- Exit code 1 means a problem, or a state that could not be opened (a
  renamed key or component: fix `states.mjs`; a changed line that
  `invoice.mjs` rewrites: fix its `REWRITES`).

For a change that touches the desktop app (`TitleBar`, `WindowControls`,
anything behind `isTauri()`), also run it against the desktop app:

```sh
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 pnpm tauri dev
pnpm audit:phone --cdp http://127.0.0.1:9333       # 440 and 560 px
```

`pnpm tauri dev` starts its own vite, so stop yours first: port 1420 must be
free. The dev app has a data folder of its own (the `dev` profile), but once
signed in it syncs the user's **real data**, and in that mode the
script only opens pages. Never add `--states` there (it refuses), never
click through dialogs that save, send or delete, and keep its screenshots in
the scratch folder.

## Look at the screenshots

A pass is not proof. The audit sees boxes, not meaning. Open the screenshots
of what you changed, at 320 px too, and look for:

- text cut so short it says nothing ("K…");
- a button or icon covered by another, or by the floating player;
- the dark backdrop of a dialog not covering the whole screen;
- a row of buttons that wraps oddly (one alone on a line).

## Fix it

- Fix the cause in the component's own CSS. Do not hide the element. Phone
  rules use `@media (max-width: 640px)` (`PHONE_MAX_WIDTH`,
  `src/composables/useIsPhone.ts`); in a script, use `useIsPhone()`.
- When words cannot fit, use a shorter phrase. Keep the full words in
  `title` and `aria-label`, in English and German (see `translate-on-sight`).
- In a flex row, decide which item gives way. Give it `min-width: 0` and an
  ellipsis, and give the items that must stay whole `flex: none`.
- Write a unit test for any behaviour that changes, such as a shorter label
  on a phone. Fake the phone with `matchMedia` and `__resetIsPhone()`, as in
  `SyncIndicator.test.ts`.
- Run the audit again. Then make it prove itself: put the old file back
  (`git show main:<file> > <file>`), check that the audit now reports the
  problem, and restore the file.

## Add what it cannot reach yet

A new dialog or status belongs in `scripts/responsive/states.mjs`:

- the component file (or `store:<id>`) that holds the state;
- the key and a value that opens it (look at the template's `v-if`);
- a `reset` that closes it again;
- `signsIn: true` when it fakes a sign-in.

A new page belongs in `routesFor` in `scripts/responsive-audit.mjs`.

## Done means

- The audit passes at 390, 360 and 320 px, with `--states`.
- For desktop changes, `--cdp` passes too.
- You looked at the screenshots of what changed.
- `pnpm test`, `pnpm lint` and `pnpm build` pass.
- The report says which widths and states were checked, and what was not.
