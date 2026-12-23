# The REST API

Scripts, automation tools (Zapier, n8n, a cron job with `curl`) and AI
assistants can use your clients, tasks, notes, timers and tracked time over plain
HTTP: the REST API on the data server, at `https://api.knorky.com/api/v1`
for the hosted service. It does everything the [AI assistant](ai-assistant.md)
can, through the same operations: what "start a timer" does is the same
whichever way it is asked.

It needs a signed-in account whose plan includes the API (on the hosted
service, every plan, Free included; see [capabilities.md](capabilities.md), feature
`api`).

## Make a key

In the app, **Settings → Account → API keys**:

1. Give the key a name you will recognise, such as "Zapier".
2. Pick how long it lasts: 30 days, 90 days (the default), 1 year or never.
3. Tick **Read only** for a key that may only read, such as one for a
   dashboard or a report.
4. **Create key.** The key (`kny_` and 40 letters and digits) is shown
   **once**. Copy it then; the list shows only its first characters after.

A read-only key may only call `GET` routes: every other call is refused
with `403` and changes nothing. The list marks such keys "read only".

Any other key can do everything you can do with your data, except make or
revoke keys: that needs your normal sign-in, so a leaked key cannot lock you out or
make more. Revoke a key in the same list; scripts using it stop working at
once. An account has at most 25 keys. Deleting all your data keeps them.

Send the key with every request:

```sh
curl -H "Authorization: Bearer $KEY" https://api.knorky.com/api/v1/clients
```

The examples below use `API=https://api.knorky.com/api/v1` and your key in
`KEY`.

## What it can do

Ids come from the list routes. `GET` takes its arguments as query
parameters, everything else as a JSON body (with
`Content-Type: application/json`); ids that are part of the path go only
there. The parameter names and rules are those of the MCP tools.

| Route                                             | Does                                                                                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspaces`                                 | the workspaces; tags and clients belong to one                                                                                               |
| `GET /clients`                                    | the clients (`include_archived`)                                                                                                             |
| `POST /clients`                                   | a new client (`name`, `color`, `hourly_rate_cents`, `currency`, `workspace_id`); the plan's limit on clients applies                         |
| `PATCH /clients/{client_id}`                      | change a client (`name`, `color`, `hourly_rate_cents`, `null` clears it, `currency`, `archived`)                                             |
| `GET /projects`                                   | the projects (`client_id`, `include_archived`)                                                                                               |
| `POST /projects`                                  | a new project (`name`, `client_id`, `color`, `hourly_rate_cents`, `default_task_type`, `workspace_id`); the plan's limit on projects applies |
| `PATCH /projects/{project_id}`                    | change a project (`name`, `color`, `client_id`, `hourly_rate_cents`, `default_task_type`, `archived`; `null` clears the client or the rate)  |
| `GET /tags` / `POST /tags`                        | the tags (`include_archived`, `workspace_id`) / a new tag (`name`, `color`, `workspace_id`)                                                  |
| `GET /tasks`                                      | tasks (`project_id`, `number`, `status`, `search`, `issue`, `task_type`, `due_by`, `sort`, `limit`)                                          |
| `POST /tasks`                                     | a new task or to-do (`project_id`, `title`, `notes`, `link`, `task_type`, `due_date`)                                                        |
| `GET /tasks/{task_id}`                            | one task, with its notes                                                                                                                     |
| `PUT /tasks/{task_id}/tags/{tag_id}` / `DELETE …` | put a tag on a task / take it off                                                                                                            |
| `PATCH /tasks/{task_id}`                          | rename (`title`), mark done or open (`done`), set or clear (`null`) the due date (`due_date`), replace the notes (`notes`; `""` clears them) |
| `DELETE /tasks/{task_id}`                         | delete a task with no tracked time and no running timer                                                                                      |
| `GET /notes`                                      | notes, newest day first, without their text (`client_id`, `project_id`, `search`, `from`, `to`, `limit`)                                     |
| `POST /notes`                                     | a new note (`title`, `text`, `note_date`, `client_id` or `project_id`, `workspace_id`); never encrypted                                      |
| `GET /notes/{note_id}`                            | one note with its text and `text_rev`; an encrypted note's text is `null`                                                                    |
| `PATCH /notes/{note_id}`                          | change a note (`title`, `text` with `base_rev`, `note_date`, `client_id`, `project_id`); not an encrypted note's text                        |
| `POST /notes/{note_id}/append`                    | add Markdown (`text`) to the end of a note, on a new line; an encrypted note is refused                                                      |
| `DELETE /notes/{note_id}`                         | delete a note; an encrypted note is refused                                                                                                  |
| `GET /timers`                                     | what runs now, and the running break                                                                                                         |
| `POST /timers`                                    | start a timer (`task_id`, `note`, `mode`: `split`, the default, or `only`)                                                                   |
| `POST /timers/{task_id}/stop`                     | stop a task's timer (`note`)                                                                                                                 |
| `POST /timers/stop`                               | stop every timer                                                                                                                             |
| `POST /break` / `DELETE /break`                   | start a break (`note`; only while breaks are on) / end it (`?resume=false` to not resume)                                                    |
| `GET /entries`                                    | the day log (`from_date`, `to_date`, `timezone`, …)                                                                                          |
| `POST /entries`                                   | add forgotten time (`task_id`, `start`, `end` or `duration_minutes`, `timezone`)                                                             |
| `PATCH /entries/{entry_id}`                       | correct an entry                                                                                                                             |
| `DELETE /entries/{entry_id}`                      | delete an entry (`?timezone=`)                                                                                                               |
| `GET /reports/totals`                             | tracked time between two dates, grouped                                                                                                      |
| `GET /reports/goals`                              | progress against the monthly goals                                                                                                           |
| `GET /reports/earnings`                           | money per client and month                                                                                                                   |
| `PUT /working-days/{date}`                        | a working day or a day off (`working`), or a day's own time (`minutes`)                                                                      |
| `POST /agent-work`                                | a coding agent's session totals on a task and day, from its add-on (see below)                                                               |
| `POST /timers/keep`                               | say that the timers of `task_ids` are still in use; ten minutes after the last such call they end by themselves                              |

The full description, with every parameter, is the OpenAPI document at
`GET /api/v1/openapi.json` (no key needed). Import it into Postman,
Insomnia, or an AI tool that reads OpenAPI.

`POST /agent-work` is for an add-on that reports what a coding agent (Claude
Code, Codex, ...) did, not for tracking your own time: it never counts in
your totals. Each report carries the session's totals so far; every count only
ever rises, so a report sent twice or late changes nothing. The `session_id`
must be globally unique for that agent, such as a UUID: sessions that share an
id count into the same rows.

Times are ISO 8601. Durations come in minutes and as `h:mm`; money in cents
of the client's currency. Routes about days take your IANA time zone, such
as `Europe/Berlin`.

### Examples

Tasks and clients:

```sh
curl -H "Authorization: Bearer $KEY" "$API/tasks?search=invoice"
curl -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"project_id": "<id>", "title": "Send the invoice"}' "$API/tasks"
curl -X PATCH -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"done": true}' "$API/tasks/<id>"
```

Timers and breaks:

```sh
curl -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"task_id": "<id>"}' "$API/timers"
curl -X POST -H "Authorization: Bearer $KEY" "$API/timers/stop"
curl -X POST -H "Authorization: Bearer $KEY" "$API/break"
curl -X DELETE -H "Authorization: Bearer $KEY" "$API/break"
```

Time entries and reports:

```sh
curl -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"task_id": "<id>", "start": "2026-10-27T09:00", "duration_minutes": 90, "timezone": "Europe/Berlin"}' \
  "$API/entries"
curl -H "Authorization: Bearer $KEY" \
  "$API/entries?from_date=2026-10-27&timezone=Europe/Berlin"
curl -H "Authorization: Bearer $KEY" \
  "$API/reports/totals?from_date=2026-10-01&to_date=2026-10-31&timezone=Europe/Berlin&group_by=client"
```

Working days:

```sh
curl -X PUT -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"working": false}' "$API/working-days/2026-12-24"
# only 4 hours on that day; the rest of the goal spreads over the other days
curl -X PUT -H "Authorization: Bearer $KEY" -H "Content-Type: application/json"   -d '{"working": true, "minutes": 240}' "$API/working-days/2026-12-23"
```

## Timers started through the API

They show in every app as running, marked **Started through the API**, and a
task's Change history says **API** for what a key changed. The server keeps
them counting while no app is open, as it does for the AI assistant's. A
break started through the API brings back, when the API ends it, the timers
it stopped.

## Answers and errors

A success is `200` with the operation's JSON as the body. A failure has a
status and `{"error": "<a sentence>"}`:

| Status | Means                                                                          |
| ------ | ------------------------------------------------------------------------------ |
| 400    | The arguments are malformed, or a parameter is unknown; the sentence names it. |
| 401    | No key, a wrong or revoked one, or `this API key has expired`.                 |
| 402    | `needs a paid plan`: the plan has no API, or a plan limit refused it.          |
| 403    | A read-only key tried to change data.                                          |
| 404    | No such id in your account (another user's ids read the same).                 |
| 422    | The operation refused the arguments, and says why.                             |
| 429    | Too many requests: slow down.                                                  |
| 500    | The server failed; try again.                                                  |

## Limits

- 10 requests a second per account, with bursts up to 60; shared with the AI
  assistant.
- Missing or wrong keys are limited per address.
- A request body is at most 4 MiB, and a request may take 30 seconds.
- A task is timed (it holds tracked time) or a to-do (a checklist item without
  time): `task_type`, set when it is created (default: the project's type) and
  never changed later. Time on a to-do is refused.
- `due_date` is a day, `YYYY-MM-DD`, in your own calendar, with no time of day.
  `GET /tasks?due_by=<today>` answers what is overdue or due today.
  Every task has a `number`, its #12 within the project;
  `GET /tasks?project_id=<id>&number=12` finds it, open or done unless
  `status` says otherwise (`number` needs `project_id`).
- `GET /tasks?sort=` takes the orders the app's task list offers: `own` (the
  default), `due` (soonest first, tasks without a date last), `last_worked`,
  `created` (newest first) or `title` (A–Z).

## Running your own server

The API is always on; it needs no setting. The key list in the app shows the
address as `API_RESOURCE` + `/api/v1`. Accounts without stored capabilities
get the server's default (`DEFAULT_CAPABILITIES`); unset, that is every
feature, so every account has the API. A sign-in token for `API_RESOURCE`
(what the apps hold) works in place of a key.

When a billing service hands out the `api` feature, upgrade the server first:
it refuses features it does not know.
