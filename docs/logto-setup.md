# Setting up sign-in with Logto

**Most people never need this.** Knorky ships pointed at the hosted service:
Settings → Account, press _Sign in or create an account_, done. Knorky also
works offline forever with no account at all.

This page is for running the login server yourself. It was written while doing
it for the first time, so every step that went wrong is called out where it
happens. The whole thing takes about ten minutes.

Prerequisite: the stack is running — see [self-hosting.md](self-hosting.md).

```sh
docker compose up -d
```

## The two ports, and why it matters

Logto serves two different things, and mixing them up is the first trap.

| Port     | What it is                           | You use it for                   |
| -------- | ------------------------------------ | -------------------------------- |
| **3001** | The **login server** (OIDC provider) | The address you type into Knorky |
| **3002** | The **admin console**                | Clicking through the setup below |

You do the setup in 3002 and then type **3001** into Knorky. It is easy to
carry the number you were just looking at across to the app.

## 1. Create an admin account

Open **http://localhost:3002**. The first visit asks you to create one.

This is a one-time manual step. Logto's CLI can create its database schema but
cannot create applications or users, so there is no way to script it.

## 2. Create the application

**Applications → Create application → Native.** Name it anything; `Knorky` is
fine.

Copy the **App ID** it gives you, a short random string such as
`abc123exampleappid`. That goes into Knorky later.

It is not a secret. A desktop app cannot keep one, which is exactly why the
sign-in uses PKCE instead of relying on a client secret.

## 3. Set the redirect URI

In that application's settings, set **Redirect URI** to:

```
http://127.0.0.1:3737/callback
```

Two things about this line:

- **Use `127.0.0.1`, not `localhost`.** Logto matches the host exactly, and
  `localhost` is a different string. It gets rejected.
- **The port number does not matter.** Knorky asks the operating system for a
  free port on every sign-in, so it will not be 3737. Logto ignores the port
  for a loopback IP address, as RFC 8252 requires for native apps. Verified in
  practice: registering 3737 and arriving on a random high port works.

Leave **Post sign-out redirect URI** empty. Knorky does not use it — signing
out revokes the token directly instead of sending you through a browser.

## 4. Create the API resource

**API resources → Create API.**

| Field          | Value                        |
| -------------- | ---------------------------- |
| Name           | anything, e.g. `Knorky Data` |
| API identifier | `http://localhost:8080`      |

The identifier must be **exactly your data server's address**. Knorky derives
the token's audience from that address rather than asking you for it twice, so
the two have to match character for character.

> **The trap that cost us the most time.** Paste that value and you may get a
> leading space with it. Logto stores the identifier verbatim — it does not
> trim — so `" http://localhost:8080"` is a different identifier and sign-in
> fails with an error that does not mention whitespace. Type it, or check it
> afterwards. The identifier is read-only once created, so fixing it means
> deleting the resource and making it again.

**Do not create any permissions.** Knorky requests `openid profile email
offline_access` and no API scopes. What binds the token to your data server is
the resource identifier itself. Permissions are for subdividing access, and
there is nothing here to subdivide.

## 5. Sign-up, email and the profile page

Sign-up asks for a **username, an email address and a password**. Logto
confirms the email with a six-digit code before the account exists, so it
needs an email connector: Logto refuses an email sign-up without one
("Enabled Email connector not found"), and it has no setting for an
unconfirmed email. Sign-in then takes the username or the email, with the
password.

The profile page is Logto's own **Account Center**, at `/account` on the
login server (`http://localhost:3001/account` locally). Users change their
name, username, email (confirmed by a code to the new address) and password
(after entering the current one) there, and see their sessions. The app links
to it from Settings → Account and from the user menu on a phone.

**Locally,** `node scripts/sync-pair/setup.mjs` sets all of this up, with the
email going to Mailpit instead of a real inbox. Start Mailpit with
`docker compose --profile dev up -d` and read the codes at
http://localhost:8025. The exact values are in
`scripts/sync-pair/logto-experience.mjs`.

**In production,** set the same up in the admin console:

1. **Connectors → Email and SMS → SMTP2GO.** In SMTP2GO, verify the sender
   domain and create an API key that may send email. In Logto, enter the API
   key, a sender address on the verified domain and a sender name, and keep
   a template for every usage type (`Register`, `SignIn`, `ForgotPassword`,
   `Generic`, `BindNewIdentifier`, `UserPermissionValidation`, `MfaVerification`,
   `BindMfa`, `OrganizationInvitation`) so no flow lacks one. Send the
   test email.
2. **Sign-in & account → Sign-up and sign-in.** Sign-up identifier
   **Username**, with **Email address** as an additional one, verified;
   **Create your password** on. Sign-in: **Username** and **Email address**,
   each with password.
3. **Sign-in & account → Account center.** Enable it, and set **Name**,
   **Username**, **Email**, **Password** and **Sessions** to Edit. Leave the
   rest off.

Users who signed up before the email was required are asked for one (and
its code) at their next sign-in.

## 6. Fill in Knorky

Settings → Account → **Use my own server**, tick it, then:

| Field          | Value                        |
| -------------- | ---------------------------- |
| Login server   | `http://localhost:3001/oidc` |
| Application ID | the App ID from step 2       |
| Data server    | `http://localhost:8080`      |

Two notes:

- **The `/oidc` is required.** The field wants the OIDC _issuer_, and Logto
  serves its provider under `/oidc`. `http://localhost:3001` on its own is not
  the issuer and discovery will 404.
- **3001, not 3002.** See the table at the top.

Save, then **Sign in**. Your browser opens, you sign in or register, and the
tab tells you to come back.

The data server does not have to be running for this. Sign-in
works regardless, because the login server is what issues the token. There is
simply nothing to send it to afterwards.

## The web app

The web app signs in through its own Logto application. A browser page
cannot use the desktop's native one: its redirect goes to the web app's own
address, not to `127.0.0.1`.

1. **Applications → Create application → Single page app.** Name it, e.g.
   `Knorky Web`, and copy its **App ID**.
2. **Redirect URI:** the web app's address plus `/auth/callback`, e.g.
   `https://app.knorky.com/auth/callback`, or
   `http://localhost:1420/auth/callback` for the dev server.
3. **CORS allowed origins:** the web app's origin, e.g.
   `https://app.knorky.com`. The browser calls Logto's token endpoint
   directly; if the sign-in fails with a CORS error in the browser console,
   this is the setting that is missing.
4. The API resource from step 4 is shared; nothing to add there.

Build the web app with that App ID in `VITE_KNORKY_CLIENT_ID` (see
[deploy-railway.md](deploy-railway.md)).

## AI assistants (MCP)

Optional. The data server can offer an MCP endpoint, so Claude can read tasks
and start timers for a signed-in user (see [ai-assistant.md](ai-assistant.md)).
It is on when the api has `MCP_RESOURCE` set — locally, `docker compose`
sets it to `http://localhost:8080/mcp`. Its path is always `/mcp`, where the
server answers; the server refuses to start with any other. AI clients sign in through Logto like
the apps, but need an API resource and an application of their own.

1. **API resources → Create API.** The identifier is exactly `MCP_RESOURCE`:
   `http://localhost:8080/mcp` locally, `https://api.knorky.com/mcp` on the
   hosted service. Name it anything, e.g. `AI assistants`. The whitespace
   trap from step 4 applies here too. **No permissions**, as for the data
   server: the identifier alone binds the token to the MCP endpoint, so a
   token for it is refused by every sync route, and a sync token by `/mcp`.
   Its **Access token expiration time** (default 3600 s) is how long an AI
   client stays signed in without a refresh token; see the note on refresh
   tokens below.
2. **Applications → Create application → Native.** Name it `AI assistants`.
   Native is the type that is public (PKCE, no secret) and still accepts an
   `https` redirect next to a loopback one.
3. **Redirect URIs**, both:

   ```
   https://claude.ai/api/mcp/auth_callback
   http://localhost:33418/callback
   ```

   The first serves claude.ai, Claude Desktop and the Claude apps; the second
   Claude Code. Here the port **does** matter: Logto ignores it only for
   `127.0.0.1`, and Claude Code's address is `localhost`. So the user docs
   tell Claude Code users to pass `--callback-port 33418`.

4. Copy its **App ID**. Users paste it into Claude as the client ID, and the
   app shows it under Settings → Account → AI assistants → Claude. Build the
   app with it in `VITE_KNORKY_MCP_CLIENT_ID`; the hosted service has it in
   `HOSTED_MCP_CLIENT_ID` in `src/config/hosted.ts`. Without a client ID, or
   without `MCP_RESOURCE` on the server, the app does not show that block.

5. Optional, for MCP clients without a browser (a bot on a server):
   **Applications → Create application → Input-limited app / CLI.** Name it
   `AI assistants without a browser`. It is a Native application that signs
   in with the device flow (RFC 8628) only. Logto sets that when the
   application is created and never changes it later, which is why it is a
   second application and not a setting of the first. It needs no redirect
   URIs. Build the app with its App ID in `VITE_KNORKY_MCP_DEVICE_CLIENT_ID`;
   the hosted service has it in `HOSTED_MCP_DEVICE_CLIENT_ID` in
   `src/config/hosted.ts`. The app then shows it under AI assistants, in the group
   **Your own bot, without a browser**. The MCP server needs no
   change: it accepts any token for its resource, whichever application
   asked. Needs Logto 1.38 or later; `scripts/sync-pair/mcp-device-check.mjs`
   checks the whole sign-in against the local Logto.

6. Optional, for ChatGPT (its plugin, see [ai-assistant.md](ai-assistant.md)):
   **Applications → Create application → Traditional web.** Name it
   `ChatGPT`. Redirect URI:

   ```
   https://chatgpt.com/connector_platform_oauth_redirect
   ```

   ChatGPT uses that one fixed address because Logto returns `iss` with
   every authorization answer (RFC 9207). Switch on **Always issue Refresh
   Token**: unlike for a Native application, Logto applies it here, so
   ChatGPT stays signed in. Its App ID is the plugin's `clientId`; its App
   secret goes only into OpenAI's plugin portal, never into a file.

**Refresh tokens.** The MCP server lists `openid`, `offline_access` and `email` in its metadata
(`/.well-known/oauth-protected-resource/mcp`). Logto gives a Native application a refresh token only
when the client asks for `offline_access` together with `prompt=consent`, as
OpenID Connect requires. A client that leaves out the consent prompt gets an
access token alone and has to sign the user in again when it expires.
Logto's "Always issue Refresh Token" does not help here: Logto applies it to
traditional web applications only, not to Native ones (checked against Logto
1.43 with `scripts/sync-pair/mcp-check.mjs`). To let users sign in less
often, raise the MCP resource's access token expiration time.

The device-flow application gets a refresh token for `offline_access` alone,
without a consent prompt. Its client must send `resource` with the device
code at the token endpoint too: with `resource` only on the device
authorization request, the first access token is opaque and `/mcp` refuses
it (checked against Logto 1.43).

Self-hosted Logto has no dynamic client registration and no Client ID
Metadata Documents (CIMD), which is why one application is registered by
hand and users paste its ID once. Once Logto supports CIMD, Claude can
register itself and that step goes away.

## Deleting accounts

Settings › Danger zone offers **Delete account** while signed in. It deletes
everything the data server keeps for the user and then the user in Logto, so
the sign-in is gone too. The server needs a Logto machine-to-machine app that
may use Logto's Management API; without one the button is not shown.

1. **Applications → Create application → Machine-to-machine.** Name it, for
   example, "Account deletion".
2. On its **Roles** tab, assign a role with the **Logto Management API**
   permission `all`. Logto offers one when you create the app ("Logto
   Management API access").
3. Put its **App ID** and **App secret** in `.env` as `LOGTO_ADMIN_CLIENT_ID`
   and `LOGTO_ADMIN_CLIENT_SECRET`, and run `docker compose up -d` again.

The server asks Logto at `OIDC_FETCH_BASE`, else at `OIDC_ISSUER` without
`/oidc`; `LOGTO_ADMIN_ENDPOINT` overrides both. The Management API's audience
is `https://default.logto.app/api` on a self-hosted Logto;
`LOGTO_ADMIN_RESOURCE` overrides it. The server checks these only when someone
deletes their account: test it with a throwaway user.

## The app's font on the sign-in pages

The hosted web app serves Iosevka at fixed addresses,
`/fonts/iosevka-latin-<weight>-normal.woff2` (weights 400, 500, 600, 700),
and lets any origin load them. To give Logto's sign-in pages the app's font
without a CDN, put this in **Sign-in experience → Branding → Custom CSS**,
with your web app's address:

```css
@font-face {
  font-family: 'Iosevka';
  font-weight: 400;
  font-display: swap;
  src: url('https://app.example.com/fonts/iosevka-latin-400-normal.woff2') format('woff2');
}
@font-face {
  font-family: 'Iosevka';
  font-weight: 600;
  font-display: swap;
  src: url('https://app.example.com/fonts/iosevka-latin-600-normal.woff2') format('woff2');
}
```

## Troubleshooting

Every message below is one we actually saw, in the order we hit them.

### Nothing happens when I press the button

It is disabled, because nothing is filled in yet. The hint underneath says
which part is missing. Open **Use my own server** and complete step 6.

### `invalid_client — invalid client <your app id>`

You pointed Knorky at **port 3002**. That is the admin console's own tenant,
which has never heard of your application.

The error itself proves it: look for `"iss":"http://localhost:3002/oidc"` in
the response. Change the login server to `http://localhost:3001/oidc`.

### `invalid_redirect_uri — redirect_uris must contain members`

Step 3 is not saved. The application's redirect URI list is empty.

### `invalid_redirect_uri — redirect_uri did not match any of the client's registered redirect_uris`

It is saved but does not match. Almost always one of:

- `localhost` instead of `127.0.0.1`
- a different path than `/callback`

The **port** is not a possible cause — that one really is ignored.

### `invalid_target: resource indicator is missing, or unknown`

Logto does not recognise the resource Knorky asked for. Either step 4 was not
done, or the identifier does not match the Data server field exactly —
check for a leading or trailing space, `http` versus `https`, and a trailing
slash.

To see what Logto actually stored, whitespace and all:

```sh
docker compose exec -T postgres psql -U knorky -d logto \
  -tAc "SELECT '['||indicator||']' FROM resources;"
```

The square brackets are the point: they make a stray space visible.

### The sign-in tab just says "Sign-in failed"

That page is served by Knorky's own loopback listener, not by Logto. The real
reason is in the app, on the Account screen, as a red line under the status.

## Checking the result

```sh
# the application, and its redirect URIs
docker compose exec -T postgres psql -U knorky -d logto \
  -tAc "SELECT id, name, oidc_client_metadata FROM applications WHERE type='Native';"

# your API resource, with whitespace visible
docker compose exec -T postgres psql -U knorky -d logto \
  -tAc "SELECT '['||indicator||']' FROM resources;"
```

A working setup looks like this:

```
abc123exampleappid | Knorky | {"redirectUris": ["http://127.0.0.1:3737/callback"], ...}
[http://localhost:8080]
```

With AI assistants set up, a second Native application (`AI assistants`, with
its two redirect URIs) and a second resource (`[http://localhost:8080/mcp]`)
show as well.

In Knorky, Settings → Account then shows **Signed in as …**, and
**Check connection** confirms the server still agrees.
