# Connecting an AI assistant

Claude can work with your tasks, to-dos and timers directly: ask it to start a
timer on the invoice task, to add a to-do, to mark something done, or how much time went into a
client last month. It talks to the data server over the Model Context
Protocol (MCP) and signs in with the same account as the app. No app window
has to be open.

This needs a signed-in account: an install that never signs in keeps its data
on your machine, where no AI assistant can reach it. Its plan must include the
API: signing in to the MCP server works on every plan, but each request on a
plan without it answers "needs a paid plan", so Claude can tell you why.

Claude uses the same operations as the [REST API](rest-api.md): the two
cannot disagree about what "start a timer" does, and share one rate limit per
account.

## What Claude can do

| Ask Claude to…                      | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| create or change a client           | A new client with a name, and if you say so a colour, an hourly rate and a currency (EUR when you do not). Claude renames a client, changes its rate (or removes it), currency or colour, and archives it or brings it back. Your plan's limit on clients applies.                                                                                                                                                                                                 |
| create or change a project          | A new project, for one of your clients or for none, and if you say so its colour, hourly rate and the type its new tasks get (a task that holds time, or a to-do). Claude renames a project, moves it to another client of the same workspace or takes it off its client, changes its rate or task type, and archives it or brings it back. Your plan's limit on projects applies.                                                                                 |
| list your clients or projects       | Archived ones only when you ask for them.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| find tasks                          | By project, open, done or all (open by default), by a word in the title, or by the Linear or GitHub issue they are linked to ("start a timer on LIN-123"); or only the to-dos, or only the tasks that hold time; or the ones due by a day ("what is overdue?"). Each says its type, its due date, whether it is running and which issues it is linked to.                                                                                                          |
| create a task                       | A task that holds time, or a to-do: a checklist item without time ("add a to-do: send the invoice"). Without a word on it, the project's default type. The type never changes later. At the top of a project, with notes if you give some, and linked to a Linear or GitHub issue if you name one. With a due date if you give one ("due Friday"). Not in an archived project. When other tasks already have the issue, it is linked anyway and Claude names them. |
| read or change a task's notes       | Claude reads the notes of one task, and replaces them with new text or clears them. To add a line, it reads them first and sends them back whole.                                                                                                                                                                                                                                                                                                                  |
| tag a task                          | Claude lists your tags, makes a new one (a name your workspace does not have yet, archived tags included), and puts a tag on a task or takes it off. A tag goes only on tasks of its own workspace; an archived tag goes on none. The task lists show each task's tags.                                                                                                                                                                                            |
| rename a task                       | A new title.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| set or clear a due date             | The day a task or to-do is due, in your calendar, without a time. It does not move the task in the list.                                                                                                                                                                                                                                                                                                                                                           |
| mark a task done, or open it again  | Done stops its running timer first, as in the app.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| delete a task or to-do              | Claude asks first. A task that holds tracked time, or whose timer runs, stays: delete its entries first, or mark it done to keep the time.                                                                                                                                                                                                                                                                                                                         |
| start a timer                       | **Starting a timer stops the others**, in every app, unless you ask to track in parallel. It also ends a running break and reopens a done task. Claude tells you what it stopped and how long ran.                                                                                                                                                                                                                                                                 |
| stop a timer, or all of them        | Wherever they run: Claude can stop a timer an app started, and the other way round.                                                                                                                                                                                                                                                                                                                                                                                |
| say what is running                 | Each running timer, for how long, and whether Claude or an app started it; and your break, if you are on one.                                                                                                                                                                                                                                                                                                                                                      |
| take a break, and end it            | A break stops every timer, as in the app. When you are back, a break Claude started brings back what it stopped, except tasks done or running again meanwhile. A break started in an app is ended, but that app brings back its own timers. Claude starts a break only while breaks are switched on in the app (Settings → Tracking); otherwise it stops the timers.                                                                                               |
| add time you forgot to track        | A finished entry on a task, from a start to an end or for a length, in your time zone.                                                                                                                                                                                                                                                                                                                                                                             |
| correct or delete a time entry      | Its start, end, length, note or task. Changing either end makes the time counted the new span, as in the app. Claude asks before it deletes. A running timer is stopped first, not edited. Claude tells you when an entry overlaps another or falls in a month you already invoiced; the change is saved anyway, as in the app.                                                                                                                                    |
| total your time                     | Between two dates in your time zone, by task, project, client or day. A time entry counts on the day it started, as in the reports.                                                                                                                                                                                                                                                                                                                                |
| show what you did                   | The entries of a day or up to a month, with their notes and a total per day: for stand-ups and timesheets.                                                                                                                                                                                                                                                                                                                                                         |
| say how long you still have to work | For each monthly goal: what is left of the month and of today, what each working day after today owes, and this week's target, both what it takes to get back on pace and the even weekly share. For a month gone by: whether each goal was reached, and by how much.                                                                                                                                                                                              |
| mark a day off, or a working day    | Changes the month plan, as in the app. Also sets how long you want to work on a day ("only 4 hours on Tuesday"); the rest of the goal spreads over the other days.                                                                                                                                                                                                                                                                                                 |
| say what you earned or can bill     | Per client and month: the amount as the month report and its Lexware invoice bill it, net and gross, what of it is on non-billable tasks, and whether the month was already invoiced and for how much.                                                                                                                                                                                                                                                             |

In clients that show them, three ready-made routines sit behind a slash
command: **/standup** (your last working day, what runs now, what today asks
of your goals), **/end-of-day** (stop what runs with a note, review today,
what is left) and **/month-close** (goals, time per client, what is not
invoiced yet).

Not yet: estimates and sub-tasks. Do those in the app.

## What you need

Two values, both in the app under **Settings → Account → AI assistants →
Claude**, each with a copy button:

- **MCP address** — where Claude connects, e.g. `https://api.knorky.com/mcp`.
  The app reads it from the server, so it is always the exact one.
- **Client ID** — tells the login server that Claude is asking. It is not a
  secret.

The group below it, **Your own bot, without a browser**, has the same address
and a client ID of its own: see [Without a browser](#without-a-browser).

The block shows only while you are signed in, and only when your server
offers it. If you do not see it, your server has the AI assistant switched
off, or (on the hosted service) it is not available yet.

## claude.ai, Claude Desktop and the Claude apps

Connectors you add on claude.ai are also available in Claude Desktop and the
Claude apps on the same account.

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Give it a name, and paste the **MCP address** as its URL.
3. Open **Advanced settings** and paste the **Client ID** as the OAuth client
   ID. Leave the client secret empty.
4. Add it, then press **Connect**. Your browser opens the sign-in page.

On a Team or Enterprise plan, an owner may have to add the connector for the
organisation first.

## Claude Code

```sh
claude mcp add --transport http --client-id <Client ID> --callback-port 33418 time <MCP address>
```

`time` is the name Claude Code shows; pick any. Then run `/mcp` inside Claude
Code and choose it to sign in.

**Keep `--callback-port 33418`.** Claude Code otherwise waits for the sign-in
on a random port, and the login server only accepts the one it knows.

### The Claude Code plugin

The plugin makes Claude track your work by itself: a timer above the prompt
with play and pause, `/track`, and a project per repository. It brings its
own connection to the hosted service; for your own server, add the server
with `claude mcp add` as above and the plugin uses it. Install it at the prompt of Claude Code:

```
/plugin install knorky-mod --marketplace knorkyapp/knorky
```

What it does, and its commands: [its README](https://github.com/knorkyapp/knorky/blob/main/knorky-mod/README.md).

Two tools are not for you to ask for. `keep_timers` lets an add-on say that
its session is still open; a timer it kept ends by itself ten minutes after it
falls silent, at the last sign. `record_agent_work` is for a coding
agent's add-on, such as the plugin, which reports with it what the agent did
in a session on a task and day: its working time, turns and tokens, and
whether it is working right now, which the app shows on the task. That is
kept apart from your own time and never counts in your totals, goals or
invoices. Claude is told never to call it because you ask.

## ChatGPT

Knorky is being submitted to OpenAI's plugin directory, which serves ChatGPT
and Codex, on the same server and the same account. Once it is listed, open
**Plugins** in ChatGPT, find **Knorky** and connect it; your browser opens
Knorky's sign-in. Tools that change data are marked as such, so ChatGPT can
ask you before it runs them; your ChatGPT settings decide whether it does.

ChatGPT reads your email address from the login server, so a ChatGPT
workspace that allows plugins for its own email domain only can check it.

## The first time

Claude sends you to the login page in your browser. Sign in with the same
account as the app — the same username or email, and the same password. Then
the browser returns to Claude, and the connector is ready. The sign-in lasts
about an hour. Whether Claude can renew it by itself depends on how it asked
the login server; if it cannot, it sends you to the login page again when the
hour is up, and signing in again is all it takes.

A server or a bot without a browser signs in another way: see
[Without a browser](#without-a-browser). A cron job that runs a fixed script
is better served by the [REST API](rest-api.md) with an API key.

An API key (`kny_…`) does not work for MCP, and an MCP sign-in does not work
for the REST API: they are two separate ways in.

### Your own MCP client

- Ask for `openid offline_access` with `prompt=consent`: the token answer then
  holds a refresh token, and the client renews the sign-in itself, without a
  browser. Only the first sign-in needs one.
- Send `resource` (the MCP address) on the token request too, not only when
  signing in; otherwise the token is not valid for MCP.
- The login server has no dynamic client registration: use the Client ID
  from the app.

### Without a browser

For a bot or a server that runs on its own, with no browser to sign in with.
It signs in with the device flow (RFC 8628): the client shows a short code,
and you confirm it on any device, your phone included. No return address, no
port to keep free, and ten minutes to confirm.

It uses its own client ID: the one in the app under **Settings → Account →
AI assistants → Your own bot, without a browser**. The
login server allows the device flow only for that one, and the browser
sign-in only for the other.

1. Ask for a code. `$AUTH` is the login server (`https://auth.knorky.com` on
   the hosted service), `$MCP` the MCP address:

   ```sh
   curl -X POST "$AUTH/oidc/device/auth" \
     --data-urlencode client_id=<the bot's client ID> \
     --data-urlencode "scope=openid offline_access" \
     --data-urlencode resource=$MCP
   ```

   The answer holds `device_code`, `user_code`, `verification_uri` and
   `verification_uri_complete` (the same page with the code filled in).

2. Show the user the page and the code. They open it, sign in with their
   account, and confirm.

3. Meanwhile, ask for the tokens every 5 seconds, with `resource` again:

   ```sh
   curl -X POST "$AUTH/oidc/token" \
     --data-urlencode client_id=<the bot's client ID> \
     --data-urlencode grant_type=urn:ietf:params:oauth:grant-type:device_code \
     --data-urlencode device_code=<device_code> \
     --data-urlencode resource=$MCP
   ```

   Until the user confirms, the answer is `authorization_pending`. Then it
   holds an `access_token` for MCP and a `refresh_token`. Without `resource`
   here, the access token is not valid for MCP.

4. When the access token expires (after an hour), get a new one with
   `grant_type=refresh_token`, the refresh token and `resource` again. Each
   answer brings a new refresh token: keep the latest one.

The user confirms once. After that the client renews the sign-in itself, for
as long as it keeps its refresh token. The refresh token is as strong as the
user's own sign-in, so store it like a password.

## Timers Claude starts

- They show in every app as running, marked **Started by your AI assistant**,
  and count up like any other timer. A task's Change history says
  **AI assistant** for what Claude changed.
- They are counted while no app is open: the server keeps them, not your
  computer.
- A break Claude started brings back, when Claude ends it, the timers it
  stopped. A break started in an app or through the REST API is ended, but
  its timers are left to whoever started it.
- **They run until stopped.** There is no idle detection for them — the
  server cannot know whether you are at your desk. Stop them from Claude, or
  from any app, like any other timer. Pressing Play on another task in an
  app also stops Claude's timer, just as it stops the app's own.
- With several timers running, each gets its share of the time, exactly as
  when they run in the apps.

## Privacy

- Claude sees only your own account's clients, projects, tasks and time.
- The sign-in Claude receives works only for this AI endpoint. It cannot be
  used to sync, and the apps' own sign-ins do not work here.
- Claude sees what a tool returns, nothing else: no reports or settings, and
  not your other data on the login server.
- To revoke access, disconnect or remove the connector in Claude
  (**Settings → Connectors**, or `claude mcp remove time` in Claude Code).
