# Changelog

What changed in each release of the desktop app, written for the people who
use it. Each release's notes are also its text on the releases page.

## Unreleased

- Deleting a task that a coding agent had worked on no longer stops the sync
  on all your devices.
- After signing in or a new version, an extra empty workspace no longer
  appears beside your own.
- While a coding agent such as Claude Code works on a task, a small
  diamond pulses on the task, next to the dot of your timer. It goes out when
  the agent is done. This needs the Claude Code plugin knorky-mod 0.6.0.
- The menu at the top left is gone: it only held Settings, which has its own
  icon at the top right, and Quit. Quit is now at the bottom of the settings.
- A new switch in Settings → General decides what the window's X does. On, as
  before, it hides the window and the app keeps running in the tray. Off, it
  quits the app.
- My Day and the Dashboard can be hidden, each with its own switch in
  Settings → Appearance. Hiding My Day also takes the sun off the tasks.
  Nothing is deleted, and the choice applies on all your devices.
- The Back button now undoes what you picked on a page: the client, project
  and tasks or notes on the tasks page, a tab in My Day, the week and view in
  the calendar, a day in the day review, the filters in history, notes,
  reports and done tasks. A reload keeps them too. Back also closes an open
  dialog, and after closing the settings it no longer opens them again.
- In the new-task dialog, the "Create more" switch sits right before the
  Create button, and both are at the right end of the dialog.
- On the tasks page, a client and each of its projects have a "⋯" menu, in
  place of the pencils: the client's after its Reports button, a project's at
  the right end of its heading. The client's menu opens its settings, adds a
  project, makes an invoice (desktop app) or a timesheet, and archives it. A
  project's menu renames it, opens its settings, adds a task or a note, opens
  its reports, and archives it. Archiving asks first. Every project now shows
  its heading, even a client's only one, with a "+" beside its menu for a new
  task in it.
- In a narrow window, the new-note dialog fills the whole window, and the
  text field takes all the room left.
- A note can be pinned and given a colour. Pinned notes
  come first, in a group of their own above the others. Pin a note with the
  pin on its card (on hover) or on its page; pick one of ten colours with the
  palette on its page. Both work on a locked encrypted note too.
- On a client's page, one switch with two icons flips between its tasks and
  its notes, in place of "Notes" and "All"; the side that is open is filled
  in. The project pills filter either
  side; a pill clicked again shows every project. With only one project and
  no tasks without a project, there are no pills. The pencil for the picked
  project is in the header, after the client's name.
- Notes show as a grid of two columns on a phone and in the side panel, and
  more on a wide screen. A note's card no longer shows its day. The search
  is round and has a row of its own, with the client and project filters
  and "New note" under it. The Notes panel opened beside a client's or a
  project's page shows only that one's notes, without the filters. Opening
  a note moves its title from the card into the page, and going back moves
  it back.
- The app opens faster, and more so the longer you have used it: it no longer reads every
  time entry you ever tracked to show today's screen. Long lists of notes open faster too.
- Editing a task, and changes from your other devices, show faster on a large account. A task's
  description that changed on another device now shows while the task is open.
- While the window is maximized, the maximize button shows the restore icon (two squares) and is
  called "Restore".
- Choosing where a task or note goes works the same everywhere: first the
  workspace, then a client or a project without a client, then the client's
  project. Switching the workspace in a new task now always offers its
  clients. The Issues panel, the notes and the reports use the same boxes,
  and a note can be moved to another workspace.

## 0.12.0 — 2026-12-18

- Clients and projects now have **notes**, shown as cards under the new
  **Notes** tab of their page and in the **Notes** panel, opened from its
  button in the right-hand bar. A note opens beside the panel, and the
  panel's full-screen button shows all notes on one page. You write a new
  note's text right in the dialog that makes it. A note is written in
  Markdown, has a title and a day, and can be searched. A line of a note becomes a to-do with
  **To-do from this line**.
- A note's page reads like a document: its title is the heading, its day,
  client and project sit under it as small buttons, and the text has room
  to write. **Delete note** and **Change password** are in its **…** menu,
  away from the text. A locked note says why its text is hidden.
- A note can be **encrypted** with its own password. Its text is encrypted
  before it is saved or synced, and the note locks again after 5 minutes
  without input or as soon as the window is hidden. Nobody can reset a lost
  password, not even us: without it the note cannot be read again, so keep
  it somewhere safe.
- In the **Day review**, each task now has its own colour, in the bar and
  beside its row. Point at a part of the bar and its task lights up in the
  list (and the other way round); click a task to open it. Under the tasks,
  the review shows what your coding agents did that day: their time, tokens
  and estimated price for each task.
- When a newer version of the app has already updated your database, this
  version no longer just stops with an error. If the newer version allows
  it, the app opens as usual and says that an update is waiting. Otherwise
  the error screen now has buttons: check for an update and install it,
  show the database file, or start with an empty database while the old
  file is kept, renamed, in the same folder. If you sync, your data then
  downloads again.
- Each client in a month's report has a new **Timesheet** button. It shows
  the month as a timesheet: one row per day with start, end, break, hours
  and the tasks worked on, the month's total, and lines for your and your
  client's signature. Print it, save it as a PDF from the print window, or
  save it as an Excel file that adds up the hours itself. Free, also in the
  web app.
- Settings now open as a window over the page you were on, and close back
  to it (with the X, Escape or a click beside it). The sections are tidier:
  **AI** has its own section with **MCP** and **AI chat**, **API keys** is a
  section of its own, the indicator colour and clock style moved into
  **Appearance**, and the switches for tracking, tasks and clients share
  one page, **Tracking & tasks**. Under **Integrations**, each service
  (Linear, GitHub, Lexware Office, …) has its own section.
- Settings › Danger zone has a new **Delete account** button while you are
  signed in. It deletes your whole account: all its data on every device,
  your connected services and API keys, and your sign-in. This computer is
  signed out and emptied. "Delete all data in your account" still keeps the
  account itself, and now says so.
- Once you have picked a sound in Settings › Sounds, a speaker button
  appears in the bar at the bottom. Click it to mute every sound, and
  again to turn them back on; your picks stay as they are. The mute
  applies to this computer only. It is also in the command palette
  (Ctrl+K) as "Mute / unmute sounds".
- To-dos now show a small number like #12 under their title, before the
  due date and tags. Each project counts on its own, and a number never
  changes while the to-do stays in its project. Numbers come from the sync
  server, so a new to-do shows its number once it has synced. AI
  assistants connected to your account can find a to-do by its number.
- An import from Super Productivity now puts your time at the hours you
  really worked, as far as the backup knows them, and the tasks of a day one
  after another. Until now every entry started at 09:00, so a day with
  several tasks showed too few hours on its timesheet. The import page says
  which times are exact and which are estimates.
- Your plan now stands next to your name at the foot of the sidebar, for
  example Free or Plus, in its own colour. With the sidebar folded, hover
  over your initials to see it.

## 0.11.0 — 2026-12-04

- New day review in the right sidebar: it shows the tasks you worked on
  yesterday, each with its time, and the day's total on top. Arrows step to
  the day before or after, up to today. Click a task's time to change it for
  that day.
- A task card now shows every issue linked to the task, not only the first.
  Each one gets its own badge under the title, in the order you linked them.
- Creating an invoice now says where it goes: "The draft invoice is
  created in Lexware Office", and the button reads "Create draft in
  Lexware Office". While the draft is on its way, a window shows each
  step, and says so when Lexware takes longer than usual.
- The week on the work-goal card makes sense again when the week runs into
  the next month. It now counts only the days of this month: on Monday 30
  November it shows that day alone, its time and its share of the goal.
  On the catch-up bar, a goal the month already meets shows no number in
  brackets.
- The new-task dialog has a small "Create more" switch. With it on, the
  dialog stays open after you create a task, ready for the next one in the
  same project. The timer/to-do choice there is smaller and quieter now,
  with a stopwatch beside "Timed" and a list beside "To-do".
- With breaks switched off, "Stepped away" in the "You were away" dialog
  no longer shows a coffee cup, so it no longer looks like a break. The cup
  appears only for "Took a break".

## 0.10.0 — 2026-11-25

- The dashboard has the workspace, client and project boxes of Reports: pick
  one and every widget shows only that time.
- A dark or other theme no longer flashes white when the app starts: the app
  opens in your theme straight away.
- New My Day page (Ctrl+8, the sun in the sidebar). Pick the tasks you want
  to do today with the sun on a task; the list starts fresh each morning and
  suggests what you left yesterday, what is overdue and what is due today.
  Its Important tab lists your starred tasks, its Due tab every open task
  with a due date. A to-do has its star on the left of its card; on any
  task the star and the sun appear over the end of its title when you point
  at it (or press S and D), and on a phone the new ⋯ on the card opens them,
  with the +. A starred task or one on My Day says so under its title.
- The on/off settings are switches now, big enough to hit with a thumb.
  A tap on the setting's name flips it too.
- Invoices and the month's money round an exact half cent up: 0.29 h at
  65.50 € is now 19.00 €, not 18.99 €. Time on a non-billable task no longer
  earns money or gets an invoice line, and a month whose only time is a few
  seconds can no longer be sent as an empty invoice. Neither can a month
  whose time has no hourly rate anywhere: the app asks for a rate instead of
  sending an invoice of 0.00. The invoice's lines, its total, the month
  report and the earnings an AI assistant reads all round the same way now.
- The AI chat says why our server turned a question down (not on your plan,
  no key stored, an answer still running) instead of blaming your key.
- New for Pro: an AI chat in the right sidebar that builds a dashboard for
  you. Ask for "my hours per client this year as a bar chart", and the chat
  adds the widget to your new Dashboard page, drawn from your tracked time.
  It also makes lists, such as the tasks you worked on longest or this
  month's tasks without a linked issue, and charts of the last few months.
  It is off until you turn it on under Settings → AI assistants, where you
  also choose Claude, ChatGPT or Gemini and enter your own API key. Keep it
  in your computer's keychain or, encrypted, in your account for all your
  devices, like your Linear key. Your dashboard follows you to every device.
- The pin on a dashboard widget puts it at the top of every client's page,
  in place of the goal card. It shows the numbers of the client you are
  looking at, so one widget, such as "earnings, last 6 months", works for
  all of them. A client without a goal gets it too. The pin again brings the
  goal card back.
- The task list can be sorted by due date, last worked, newest first or
  title, and grouped by last worked, by due date or not at all. The new
  button at the end of the project pills sets both, and your choice follows
  you to every device.
- A new API key can be read only: scripts with it, such as a dashboard, can
  read your data but change nothing. The list of keys marks such keys.
- A task's details show your time next to the coding agents' time on it, as
  bars, this month and in total, with how much the agents did against you
  ("agents 3.2× your time"). Each agent's tokens and estimated price are
  listed under the bars.
- The "Edit time" window shows the time you worked on the task today in its
  field again, instead of always 0.
- A group's head that you tick off while its sub-tasks are still open now
  stays in its place, crossed out, so the sub-tasks keep their heading. It
  leaves the list with the last of them, and shows in the Done list too.
- Buttons are smaller and more even across the app: one height, one font
  size, and a quieter hover. On a touch screen they stay big enough for a
  finger. Buttons have a raised edge, a bit like old Windows
  buttons, and the main ones press down when you click them. All buttons
  have the same, nearly square corners.
- A task whose group head is no longer in its project (deleted, or moved to
  another project) no longer vanishes from the task list. It now shows at
  the top of its project.
- Guests with a project link can open a to-do to read its description, its
  due date, and when it was created and completed. They can only read these
  details; they cannot change them.
- "AI & API" in Settings → Account is now two pages: **AI assistants**, with
  what Claude needs to connect, and **API keys**. The AI assistants page also
  has a group for your own bot or a server without a browser: it signs in by
  showing a short code that you confirm on your phone or any other device.
- A task or to-do can have a due date. Set it in the task's details. The card
  then says "Due today", "Due tomorrow", a weekday or a date, and "Overdue"
  once the day has passed. A date does not move the task in its list. Due
  dates also come along when you import from or export to Super Productivity.
- The task details are tidier: the tracked time, the due date and the created
  date line up as a small table, and clicking into the description no longer
  pushes everything under it down.
- A day's own time in the month plan is easier to set. A pencil appears on a
  day when you point at it. The window now has a slider and − and + buttons
  that change the time by 5 minutes. For a day with time already tracked, it
  shows that time and what is still to work. Opening today no longer starts
  from what is left of the day, which used to cut its own time short when
  saved.

## 0.9.0 — 2026-11-12

- A project can now have guest links. Each link names one guest, who sees the
  project's to-dos, adds new ones, renames them and ticks them done, without
  an account. Every to-do a guest adds is yours and carries their name in the
  project's "Author" field. Make links on the project's page; they need the
  plan that has client share links.
- The running badge on the taskbar icon comes back when you open the window
  from the tray. Before, only the tray icon showed it.
- Ctrl+K opens a palette that finds tasks, projects, clients and commands.
  Enter on a task starts its timer, Alt+Enter opens it. Ctrl+Shift+F opens the
  same palette.
- Ctrl+/ (Ctrl+Shift+7 on a German keyboard) lists every keyboard shortcut,
  and the palette offers the list too. Ctrl+Alt+B starts or ends a break, and
  Ctrl+Alt+P goes back to the previous task. Shortcuts no longer fire while a
  dialog is open.
- The task list is one Tab stop: the arrow keys move between tasks, Enter
  opens one and Space starts or stops its timer. A "Skip to content" link is
  the first Tab stop.
- Buttons show their shortcut in the tooltip. Start, stop and edit buttons
  name the task they act on for screen readers, and screen readers hear when
  a timer or a break starts, stops or switches.
- One visible focus ring everywhere. Project pills and the sidebar workspace
  are real buttons, the Done section opens with a button, and workspaces can
  be moved up or down from their menu. Text contrast is better in several
  themes.
- Settings → Account no longer has a "Check connection" button: the app
  checks your account and plan by itself. The Sync page's expert view has
  "Test server" (the former "Test connection") and "Reload account".
- Settings read top to bottom: each setting shows its name, what it does, and
  then its button or list, with a line between settings. A switch stays to the
  right of its name. Buttons in settings are smaller, and the account page is
  tidier: "Email and password" leads to the login page, and searching
  settings for "password" finds it.
- Clients and projects can have their own task fields, next to the
  workspace's. A task shows its workspace's fields, then its client's, then its
  project's. Add them on the client's or the project's page, under "Task
  fields". Older versions of the app pause sync until they are updated.

## 0.8.0 — 2026-11-09

- Signed in, the app shows your account's plan under Settings → Account, with
  a link to upgrade or to manage your subscription. When your plan does not
  cover something, such as a second workspace, client or project, the app
  says so and offers the upgrade, instead of the change disappearing after
  sync. Items your plan keeps read-only say so; you can still archive or
  delete them. Before the first sync, the app checks that your data fits your
  plan and uploads nothing until it does; if it cannot read your plan, it
  says so and waits until you try again. Without an account nothing changes:
  the app has no limits. Sync needs this version: older versions pause sync
  until updated.

## 0.7.0 — 2026-11-09

- One Linear or GitHub issue can now be linked to several tasks. The app
  links it and tells you which other task has it too, with a button to open
  that task. Sync needs this version: older versions pause sync until updated.
- Projects can hold to-do tasks: tasks you tick off without tracking time.
  Choose the type when you create a task, and set a project's default in its
  settings.
- Share read-only pages with a client: on a client's settings page, create
  links that need no account to open. Each link has a name only you see, and
  shows only the parts you pick: what you are working on now, the month's
  tasks and time (with or without amounts), and monthly goals. A client can
  have up to ten links. Change or turn off each one at any time. Needs an
  account on the Pro plan.
- The popup behind "Work today" now shows the client and project each task
  belongs to.
- Smoother keyboard use in small places. Home and End work in the
  workspace, client and project pickers. In the task picker they move the
  cursor in what you typed, and the highlighted task stays when the pointer
  leaves the list. Changing a task's time starts in the time field. Escape
  in the new-tag field and in the saved views menu goes back one step, not
  out of everything.
- A workspace can stay out of today's total at the top, for a private workspace
  say. Turn off the switch beside its name in that popup, or "Include in daily
  total" in its settings. The popup still lists that work, dimmed, and reports
  and invoices still count it.

## 0.6.0 — 2026-11-05

- The desktop app now runs on Linux too. The releases page has an AppImage,
  which runs on most systems, and a .deb package for Debian and Ubuntu. Both
  update themselves. Two things work only on Windows for now: the question
  about time you were away, and the button that opens the emoji panel.
- Settings under Account now link to the privacy policy, the terms of use
  and the legal notice.
- If you forget a timer, your computer now tells you: one message per timer once
  it has run for 9 hours, also while the app waits in the tray. You can
  change the hours or turn the message off in Settings under Tracking.
- Pages no longer jump while they load. Grey placeholders hold the place
  of the tasks, the timer in the title bar, the sidebar's clients and the
  reports until everything is there, and the tasks page no longer flashes
  "start your first task" when you have tasks.
- Dialogs behave better with the keyboard: Tab stays inside the open
  dialog, Escape closes it, and when it closes you are back where you
  were before it opened. This includes adding time to a day, a day's task
  list, a day's own time in the month plan, the task search and the "you
  were away" question, which Escape never answers for you. It also covers
  the new API key, where the token is kept, the repository and customer
  pickers, the sync questions and the welcome screen, and the panels that
  slide in: a task's details, which Escape now closes too, the sync
  details and, on a phone, the running timers. The update-in-progress
  notice and the "which data to keep" question cannot be closed with
  Escape. A click outside never closes the new API key, so you cannot lose
  it by accident.
- Menus work with the keyboard: the arrow keys move through their items,
  Home and End jump to the first and last, typing a letter goes to the
  item that starts with it, and Escape closes the menu and puts you back
  on its button. This covers the title bar's menu, the account menu, the
  workspace menu in the sidebar, the client and project switcher in the
  title bar on a phone, and the hidden steps of the path and the "more"
  menu in the status bar. A menu near the edge of the window now stays
  fully on screen.
- The popups behave the same way: the running and recent tasks under the
  timer, today's total, a task's tags and the workspace, client and project
  choices of a new task and of the reports. Escape closes the popup alone,
  even inside a dialog, and puts you back on its button; a click outside
  closes it, and near the edge of a narrow window it stays on screen. The
  tags to add to a task now open in a popup under "Add tag", and in the
  choices the arrow keys move from one to the next.
- Buttons that show only a picture now say what they do: point the mouse
  at one and rest, or move to it with Tab, and its name appears beside it.
  This covers the title bar (menu, search, break, add task, settings and
  the window buttons), the play and pause button of the running task and
  the floating player on a phone, the start, stop and done strips on a
  task, adding a task alongside and taking it out of a group, and the
  settings cog and close button of the sidebar. On a phone a tap just
  does its job, with no label in the way, and a click or tap that opens
  a dialog or menu leaves no label behind when it closes.
- The switches between two or three options now work with the arrow keys:
  Graph and Calendar on Reports, Linear and GitHub on Issues, and Overview
  and Expert mode in the sync details. Tab goes to the switch, the arrow keys
  move between its options.
- On Issues, the project a new task goes to is now a field you can type
  in: type part of a project's name to narrow the list, pick with the
  arrow keys and Enter, or press Escape to keep the one you had. In the
  task picker of the reports and of adding time to a day, a screen reader
  now hears which task is highlighted as you move through the results.
- The app runs only once. Starting it again while it runs, even when it is
  closed to the tray, opens the window you already have instead of a second
  copy.
- The window opens where you left it: same place, same size, maximized if it
  was.
- New setting "Start when you sign in", off at first: the app starts when you sign
  in and waits in the tray.
- Browser habits are gone from the app: F5 no longer reloads the page, Ctrl+P
  no longer opens printing and Ctrl+F no longer opens a search bar. The
  right-click menu stays only for copy and paste, in text fields and on
  selected text.

## 0.5.0 — 2026-11-02

- Reports has a new "Coding agents" card: how long coding agents such as
  Claude Code worked for you today, this week and this month, how many
  tokens they used, and an estimated price. A task's details show the same
  for that task. None of it counts as your working time.
- A timer started by your AI assistant, through the API or on another
  device now shows a small icon beside it instead of a line of words. Point
  at the icon to read who started it.
- The "Breaks" switch in Settings → Tracking now applies on all your
  devices. Your AI assistant starts a break only while it is on; otherwise
  it stops your timers.
- Dates now follow the app's language by default: 30.10.2026 in German,
  10/30/2026 in English. ISO, European and US stay available in Settings →
  Date, time & numbers.
- A task's details show when it was created right below today's tracked
  time, instead of near the bottom.
- Clicking the running task in the title bar opens it again when it
  belongs to a project without a client and a client's page was open.
  Before, the page stayed on that client and showed no tasks.
- The calendar's week and day show 06:00 to 22:00 again, every week the
  same, so you can click any of those hours to add time. Only work that
  starts earlier or ends later adds an hour before or after it.

## 0.4.0 — 2026-10-30

- The download is smaller. Fira Code is no longer part of it: the app
  downloads it the first time you choose it in Settings → Appearance, and
  keeps it. There you can also choose any font installed on your computer,
  under "Show installed fonts".
- "Dashboard" is now called "Reports", with a new icon. At the top you
  choose a workspace, client and project, and the app switches to them too.
  A client's or project's Reports button opens it with that one already
  chosen, and projects without a client have reports now as well. The
  detailed report is one click away, under "Breakdown".
- The calendar's earnings now also count project and workspace rates, as
  the reports do, and include projects without a client.
- In a narrow window, the calendar can now be reached: the bottom bar has
  a "⋯" button whose menu opens the calendar, the issues and report
  panels, and the history. The path on the left has more room for itself.
- The calendar shows what the week adds up to: each day's hours under its
  name, and above the calendar the total of the week, day or month on
  screen, what it earned (blurred until you click it), and how it split
  over your projects, in their colours. For one client with a work goal, the total also shows how far
  it is towards that goal.
- Typing a new tag's name no longer brings up saved logins or e-mail
  addresses to fill in.
- The calendar's week and day are tidier. Short entries are no longer
  drawn over each other: what starts inside a short block joins it, and a
  task you came back to after a pause of up to 10 minutes is one block.
  Each block shows its time, a long name ends in "…", and its left edge
  has the project's colour. A block of several tasks lists them, and a
  click on it shows each with its time, to open one. The day's hours now
  follow the week: from an hour before its first work to an hour after
  its last, so there is no empty morning or evening to scroll past.
- The sidebar is roomier: a workspace's name has more space, and a click
  on it folds or unfolds the workspace. Its arrow shows only when you point
  at it, or while the workspace is folded. An empty workspace offers small
  "Project" and "Client" buttons right where it says it is empty.
- The sidebar shows your name under your account, not your e-mail
  address. The e-mail still shows when you point at it, and when your
  account has no name.
- The app now opens on the client and project you last tracked time on,
  also when you tracked it on another device. Before, it could open on the
  client you had added last.
- Workspaces can now have task fields: text, multi-line text or a
  selection. You set them up when you edit a workspace, and every task in
  it shows them in its details, under Fields. Search also finds a task by
  what you typed into its fields.
- A task's hourly rate has moved into a new "Fields" section below the
  description. The section starts closed; click it to see and change the
  rate.
- In the new-task dialog, the issue title offered after you type an issue
  number is now shown in full, however long. Before, only its first line
  was visible.
- When sync was paused because this version and the sync server did not
  match, it now starts again by itself as soon as the server takes this
  version again, at launch or within the hour. No update needed.
- When you come back after time away, "Stepped away" is now always one of
  the answers: the time you were away is not counted and the timer keeps
  running. With "Breaks" switched on in the settings, it reads "Took a
  break" and also saves the time as a break.
- With "Breaks" switched on, a coffee cup in the title bar starts a break:
  the running timers stop, and the cup shows how long the break has run.
  Click it again to end the break and get back to the tasks it stopped.
  In a narrow window it sits in the player at the bottom.
- A task's details now show only the tags the task has, each with an × to
  take it off. The other tags appear once you click "Add tag", where you
  can also make a new one.
- A new tag can have any color: the last swatch opens your system's color
  picker. Making a tag on a task now saves with a tick and cancels with a
  cross, so the form fits in the narrow panel.

## 0.3.0 — 2026-10-28

- In a work goal's month plan, hold a day (or right-click it) to set how
  long you want to work that day. The plan asks exactly that of it and
  spreads the rest of the goal over the other working days. A pin marks
  such a day; "Automatic" takes the time away again.
- The month plan of a work goal now also shows next month. Take its days
  off before it starts, and see how many hours each working day will need.
- Settings → Account is now three pages: Account (sign in and out, your
  profile), Sync (status, resync, refused changes) and AI & API (connecting
  an AI assistant, API keys). With the official service, Account no longer
  shows the sign-in server's address.
- New under Settings → Account → AI & API: API keys. Make one, and scripts and other
  tools can use your clients, tasks, timers and tracked time through the
  REST API. Each key has a name and an expiry, is shown only once, and can
  be revoked. Available on paid plans. Timers a script starts read
  "Started through the API".
- When feedback cannot be sent because our server did not take it, the
  message now says so, instead of asking you to check your connection.
- New under Settings → General: "Share usage statistics" and "Send error
  reports". Both are off until you switch them on. They send which pages
  and features you use, or what went wrong and where, never names, texts or
  tracked times.

## 0.2.0 — 2026-10-23

- Click the sync icon in the status bar to see the sync details: what the
  status means and what to do about it, how many changes wait or were not
  saved, a connection test, what happened since the app started, and the
  app's version. The details also have a page of their own; open it from
  the panel's top corner, or from Settings → Account → "Sync details".
- Click the app version there seven times to turn on expert mode: every
  sync detail, down to each waiting change and the server's address, to
  copy for a bug report.
- Own sounds: choose several files for one moment, and each time one of
  them plays at random, never the same one twice in a row. Up to ten per
  moment; each file can be played or removed on its own.
- New sound under Settings → Sounds: "Sound when a task is added", also
  for tasks added from an issue.
- The question about the time you were away now comes the moment you are
  back at the computer, not a minute or so after you started working again.
- In that question, each answer has its own icon and colour, and "Didn't
  work" says how much time it leaves uncounted.
- "Took a break" is now offered only when you switch on the new setting
  Settings → Tracking → "Breaks". It is off at first.
- The buttons in the right-hand bar are larger and further apart, so they
  are easier to hit with the mouse.
- With the plain clock style, a running clock's minutes no longer jump
  sideways while its colon blinks.
- The calendar no longer paints days nobody worked when a timer was found
  still running after a gap: its block ends where its counted time ends.
- If you reload or update the app while it asks what you did while it was
  closed, it asks about the whole time again, and counts each minute once.
- New versions are no longer downloaded on their own. When one is out, the
  bar at the bottom of the window says so; click it to download, then
  restart to install. Your running timers carry on.
- New setting under Settings → General: "Download updates automatically",
  for downloading new versions as soon as they are out.
- The app looks for a new version every hour and when you come back to its
  window, instead of every four hours.
- The start sound no longer plays when you add a task to one already
  running, or switch from one running task to another.
- The dots on the timer for tasks running alongside are a little bigger
  and show a plus.
- "Send feedback" at the bottom of the sidebar, above your account: write
  to us from the app. Signed in, you can choose to send it anonymously.

## 0.1.2 — 2026-10-19

- A test of the automatic updates; nothing else changed.

## 0.1.1 — 2026-10-19

- The first release of the desktop app for Windows. It keeps itself up to
  date: new versions are found at launch and every few hours, and install
  when you restart or quit the app.
