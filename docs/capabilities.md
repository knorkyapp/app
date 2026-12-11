# Account capabilities

What an account may do: how many workspaces, clients, projects and tasks it
may have, and which named features it may use. The data server stores this per
account and enforces the limits on every uploaded change. Where the numbers
come from is up to whoever runs the server: out of the box nothing is limited.

This page is the reference. To run your own server with limits, see
[Capabilities and limits](self-hosting.md#capabilities-and-limits) in
`self-hosting.md`.

## The document

An account's capabilities are one small JSON document:

```json
{
  "version": 1,
  "label": "Free",
  "limits": { "workspaces": 1, "clients": 1, "projects": 1, "tasks": null },
  "features": ["client-share"]
}
```

| Field      | Rule                                                                                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`  | Required. Must be `1`, the only version this server reads.                                                                                                           |
| `label`    | Optional (`null` or left out). A short name for people to read, such as `"Free"`. At most 40 characters, not blank. Nothing matches on it.                           |
| `limits`   | Required. An object with all four keys below. Any other key is refused.                                                                                              |
| `features` | Required. A list of feature names, each at most once. Only the known names are allowed: today `"client-share"`, `"api"` and `"ai-chat"`. An unknown name is refused. |

The four limits are `workspaces`, `clients`, `projects` and `tasks`. Each is
required and is either a whole number from `0` to `4294967295` or `null`.
`null` means no limit, and `0` means none at all. A missing key is an error,
not "no limit". Any other key in the document is refused too, so a typo cannot
silently do nothing.

The server switches one feature on and off itself: `api` opens the REST API
(`/api/v1`, see [rest-api.md](rest-api.md)), the MCP tools for AI assistants,
and making API keys. Without it, `/api/v1` and `POST /account/api-keys` answer
`402 "needs a paid plan"`, and every MCP tool call answers the tool error
`needs a paid plan`; signing in to the MCP server still works. The other
features the server only stores and reports; the apps read them from
`GET /account`: `client-share` lets a user send clients a link to their page,
and `ai-chat` opens the AI chat in the desktop app, which builds the
dashboard's widgets (`hasFeature` in `src/capabilities/features.ts`). The
server does not refuse `dashboard_widgets` rows without `ai-chat`: a widget an
account already has keeps syncing after its plan changes.

The server must know a feature before anyone may set it: upgrade the server
before a billing service starts sending a new one.

An account with no stored document has the server's default: the document in
`DEFAULT_CAPABILITIES`, or, when that is not set, no limits and every known
feature. A stored document that a later server no longer reads is treated the
same way, so a format change never locks anyone out.

## Setting an account's capabilities

```
PUT /internal/accounts/{sub}/capabilities
Authorization: Bearer <machine token>
Content-Type: application/json

{ "version": 1, "label": "Free", "limits": { ... }, "features": [] }
```

`{sub}` is the account's id: the `sub` claim of its sign-in token. It must be 1
to 255 characters. The body is the whole document; it replaces whatever was
stored, and nothing is merged. Setting an account that has never signed in is
fine.

The route exists only when `CAPABILITIES_CLIENT_ID` is set. Otherwise the path
does not exist and answers `404`. It is rate limited like the other routes.

**Who may call it.** A machine-to-machine application in your login server
(Logto), not a person:

1. Create a machine-to-machine application and put its application ID in
   `CAPABILITIES_CLIENT_ID`. The token's `sub` must equal that ID.
2. Grant it the scope `capabilities:write` on the data server's API resource
   (the same resource the apps' tokens are issued for).
3. Fetch a token with the client-credentials grant for that resource and send
   it as the bearer token.

The token is verified like every other token the server takes. Its `scope`
claim may be a space-separated string, as OAuth 2.0 defines it, or a list of
strings; a claim of any other shape counts as no scopes. A valid token for any
other client, or without the scope, is refused.

| Answer | Meaning                                                                                                                                                          |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `204`  | Stored. No body.                                                                                                                                                 |
| `400`  | The account id is not 1 to 255 characters, or the body is not valid JSON or not a valid document. For a document that is not valid, the `error` names the field. |
| `401`  | The bearer token is missing or invalid.                                                                                                                          |
| `403`  | A valid token, but not the capabilities client's, or without `capabilities:write`.                                                                               |
| `404`  | `CAPABILITIES_CLIENT_ID` is not set: the route is off.                                                                                                           |
| `500`  | The database failed. The answer carries no detail; the server logs it.                                                                                           |
| `503`  | The login server could not be reached to check the token. Try again shortly.                                                                                     |

A request without `Content-Type: application/json` is answered `415`. A body
that is not JSON at all is refused by the web framework itself, with a
plain-text `400`. Every other error is JSON, `{ "error": "..." }`. The server logs the account id and the
reason for each change, never the token or the body.

## What an account sees

`GET /account` with the person's own token answers their capabilities and, when
the server is configured with them, two links:

```json
{
  "capabilities": {
    "version": 1,
    "label": "Free",
    "limits": { "workspaces": 1, "clients": 1, "projects": 1, "tasks": null },
    "features": []
  },
  "upgradeUrl": "https://example.com/upgrade",
  "manageUrl": "https://example.com/manage",
  "canDeleteAccount": true
}
```

`upgradeUrl` is `ACCOUNT_UPGRADE_URL` and `manageUrl` is `ACCOUNT_MANAGE_URL`.
`canDeleteAccount` is whether `DELETE /account` is there: the server has
`LOGTO_ADMIN_CLIENT_ID` (see "Deleting accounts" in
[logto-setup.md](logto-setup.md)). It is always sent.
A key whose setting is not set is left out of the answer, not sent as `null`.
The server never contacts either address. Without a valid token the answer is
`401`; if the database fails it is `500`.

### In the app

The app reads `GET /account` after signing in, at launch and on _Check
account_, and keeps the last answer per account, so the limits also hold
offline (`src/stores/plan.ts`). An answer it cannot read counts as no limits.
It computes the editable set itself (`src/capabilities/editableSet.ts`), with
the same cases as the server (`server/tests/fixtures/editable-set.json`), and
blocks what the server would refuse: a new workspace, client, project or task
past the limit, and changes to read-only items. The tidy-up changes the server
allows (archiving, deleting, "in daily total") stay possible. Each block opens
the upgrade window, which shows no price and links to `upgradeUrl`. Until the
workspaces, clients, projects and tasks are read, the app blocks nothing and
leaves the decision to the server. Before a first upload it checks that the
device's data fits; if not, nothing is uploaded until the account has room, and
the question comes back after a relaunch. If `GET /account` cannot be reached
and no answer is kept, the upload waits too, until a retry reads the plan. When a new answer from the server allows
more than the last one for the same account, the changes refused with `402`
are put back. Signing out does not do this. Without `upgradeUrl` (a
self-hosted server) the app only explains and offers no upgrade.

## Limits in practice

A limit is checked when an uploaded change would make a row come alive: a new
row, or a soft-deleted row restored. Past the limit the change is refused with
code `402` and the reason `needs a paid plan`; see
[Rejected changes](sync.md#rejected-changes). An unlimited account is never
checked. A limited account's uploads, and its AI assistant's writes, are applied
one at a time, so two devices cannot both take the last free place.

### The counting rule

- Rows that exist count, archived ones included.
- Soft-deleted rows (`deleted_at` set) do not count.
- A client's default project (its id is the client's id plus `:no-project`)
  never counts and is never limited itself.
- Coming alive counts. A row that is new, or one whose soft-delete is lifted,
  is counted against the limit. Lifting a soft-delete takes a restore change,
  which is a change with the metadata `"restore"`; any other change cannot
  clear `deleted_at` (see [Conflict rules](sync.md#conflict-rules)). A row
  that is written deleted, as one under a deleted parent is, does not come
  alive and is not counted.

Lowering a limit never deletes or hides anything. Everything the account has
stays readable and syncs down; the rule below only decides what may still be
changed.

### The editable set

When an account has more workspaces, clients or projects than its limits allow
(it was on a higher limit before, or the limit was lowered), the oldest ones
stay editable and the rest become read-only.

1. Of the workspaces, the oldest `workspaces` are editable.
2. Of the clients inside an editable workspace, the oldest `clients` are
   editable.
3. Of the projects inside an editable workspace, whose client is editable (or
   which have no client), the oldest `projects` are editable. A client's
   default project is not among them: it is editable exactly when its client
   is.
4. Soft-deleted rows are not considered at all. Archived rows are, and
   keep their place.
5. "Oldest" is by `created_at`, compared as an instant, so `+02:00` and `Z`
   timestamps order correctly. A timestamp that does not parse sorts after
   every one that does. Ties go to the smaller id.
6. A `null` limit makes everything of that kind editable.

Tasks have a limit for counting only; they are not part of the editable set. A
task, and everything under it (time entries, links, tags), is read-only when
its project, or that project's client or workspace, is. A client's goals and
invoice exports are read-only when their client or its workspace is.

A change is refused with `402` when the row it touches, before or after the
change, sits under a workspace, client or project outside the editable set. A
workspace, client or project that is alive is itself part of that check.
Writing a row under an ancestor that is soft-deleted adds nothing:
that ancestor is not alive, so the row is stored deleted, as it would be on any
account.

Some changes stay possible on read-only rows, so the account can tidy up:

- a delete,
- a `PATCH` that names only `deleted_at`, `archived`, `in_daily_total`
  (it only changes what the app's day total shows) and `updated_at`,
- a `PUT` of a row the server does not have yet that is stored deleted (made
  and deleted while offline); any other `PUT` is never exempt,
- stopping, banking or claiming a running time entry: a `PATCH` of a
  `time_entries` row that has no `end_time` yet and names only `end_time`,
  `duration_ms`, `heartbeat_at`, `owner_device_id`, `note` and `updated_at`.

A restore is never one of these, even though it names only `deleted_at` and
`updated_at`: it brings the row back to life, so the row must also land inside
the editable set.

On a limited account, an alive workspace, client or project cannot be given
another `created_at`, even when it is editable, because its age decides the
editable set and rewriting it would let a read-only row take its place. The
check compares instants where both timestamps parse, and otherwise as text:
sending the same moment in another notation is fine.
A client's default project is exempt.

### The shared cases

[`server/tests/fixtures/editable-set.json`](../server/tests/fixtures/editable-set.json)
holds the cases of the editable-set rule: limits, the workspaces, clients and
projects, and which of them end up editable. Every implementation of the rule
must pass all of them. The server's tests read the file; any other
implementation of the rule, such as an app's, must pass the same cases.

## Settings

| Variable                 | Effect                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEFAULT_CAPABILITIES`   | The document an account has until one is set for it. Unset or blank: no limits, every known feature. A malformed one stops the server at startup. |
| `CAPABILITIES_CLIENT_ID` | The machine-to-machine application allowed to call the route above. Unset: the route is off and `404`s.                                           |
| `ACCOUNT_UPGRADE_URL`    | An http(s) address handed to the apps as `upgradeUrl`. Unset: none is sent.                                                                       |
| `ACCOUNT_MANAGE_URL`     | An http(s) address handed to the apps as `manageUrl`. Unset: none is sent.                                                                        |

With none of the four set, the server behaves as it always did: nothing is
limited, `/internal/*` answers `404`, and `GET /account` sends no links.

The full list of server settings is in [server/README.md](../server/README.md).
