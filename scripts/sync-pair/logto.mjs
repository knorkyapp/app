// Prepares the local Logto (docker compose) for a sync-pair run: one test
// application that both apps sign in through, and one test user. Also sets up
// what end users see — sign-up, email, profile page (logto-experience.mjs).
//
// Uses Logto's Management API with the `m-default` machine-to-machine app
// that every self-hosted Logto seeds in its admin tenant. Its secret is read
// from Logto's own database inside the compose Postgres container — this only
// ever runs against a local stack.
import { execFileSync } from 'node:child_process'
import { prepareExperience } from './logto-experience.mjs'

const ADMIN_TOKEN_URL = 'http://localhost:3002/oidc/token'
const MANAGEMENT_RESOURCE = 'https://default.logto.app/api'

function postgresQuery(env, sql) {
  return execFileSync(
    'docker',
    [
      'exec',
      env.postgresContainer,
      'psql',
      '-U',
      env.postgresUser,
      '-d',
      'logto',
      '-t',
      '-A',
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim()
}

async function managementToken(env) {
  const secret = postgresQuery(env, "select secret from applications where id = 'm-default'")
  if (!secret) throw new Error('Logto has no m-default application: is the compose stack up?')
  const res = await fetch(ADMIN_TOKEN_URL, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`m-default:${secret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      resource: MANAGEMENT_RESOURCE,
      scope: 'all',
    }),
  })
  if (!res.ok) throw new Error(`Logto management token: ${res.status} ${await res.text()}`)
  return (await res.json()).access_token
}

async function api(env, token, method, path, body) {
  const res = await fetch(`${env.logtoUrl}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Logto ${method} ${path}: ${res.status} ${await res.text()}`)
  return res.status === 204 ? null : res.json()
}

/**
 * Two applications, as in production: the desktop's is Native, which lets it
 * return to a loopback address on any port the OS picks; the web app's is a
 * single-page app, which only accepts its exact callback.
 */
async function ensureApp(env, token, { name, type, redirectUris }) {
  const apps = await api(env, token, 'GET', `/applications?search=${encodeURIComponent(name)}`)
  const found = apps.find((a) => a.name === name && a.type === type)
  const oidcClientMetadata = { redirectUris, postLogoutRedirectUris: [] }
  if (found) {
    await api(env, token, 'PATCH', `/applications/${found.id}`, { oidcClientMetadata })
    return found.id
  }
  const created = await api(env, token, 'POST', '/applications', { name, type, oidcClientMetadata })
  return created.id
}

/**
 * Each test user has an email, as sign-up now requires one: without it, Logto
 * would stop the sign-in to ask for one. `.test` is a reserved domain, and
 * locally every email lands in Mailpit anyway.
 */
async function ensureUser(env, token, username) {
  const primaryEmail = `${username}@${env.slug}.test`
  const users = await api(env, token, 'GET', `/users?search=${encodeURIComponent(username)}`)
  const found = users.find((u) => u.username === username)
  if (found) {
    // Reset every run, so a password changed by hand cannot break the harness.
    await api(env, token, 'PATCH', `/users/${found.id}/password`, { password: env.password })
    await api(env, token, 'PATCH', `/users/${found.id}`, { primaryEmail })
    return found.id
  }
  const created = await api(env, token, 'POST', '/users', {
    username,
    primaryEmail,
    password: env.password,
  })
  return created.id
}

/**
 * An API resource, so a sign-in may ask for tokens for it. On a fresh stack
 * not even the data server's own one exists (docs/logto-setup.md, step 4).
 */
async function ensureResource(env, token, indicator, name) {
  const resources = await api(env, token, 'GET', '/resources?page_size=100')
  if (!resources.some((r) => r.indicator === indicator)) {
    await api(env, token, 'POST', '/resources', { name, indicator })
  }
}

/**
 * The two test applications and the test users, created or brought back to
 * the expected state. `usernames` defaults to the one user the measuring run
 * signs in as; every user gets the same local-only password.
 */
export async function prepareLogto(env, usernames = [env.username]) {
  const token = await managementToken(env)
  await prepareExperience(env, (method, path, body) => api(env, token, method, path, body))
  await ensureResource(env, token, env.apiUrl, 'Data server (test)')
  const desktopClientId = await ensureApp(env, token, {
    name: `${env.appName} (desktop)`,
    type: 'Native',
    redirectUris: ['http://127.0.0.1:3737/callback'],
  })
  const webClientId = await ensureApp(env, token, {
    name: `${env.appName} (web)`,
    type: 'SPA',
    // The test run's own web server, and the everyday `pnpm dev` one, so the
    // same application serves a web app signed in by hand.
    redirectUris: [`${env.webUrl}/auth/callback`, `${env.devWebUrl}/auth/callback`],
  })
  const users = []
  for (const username of usernames) users.push(await ensureUser(env, token, username))
  return { desktopClientId, webClientId, userId: users[0] }
}

/**
 * What an AI assistant signs in through, as docs/logto-setup.md sets it up
 * for real: the MCP address as its own API resource, and one Native
 * application with Claude's return address and Claude Code's fixed loopback
 * one. Created or brought back to that state.
 */
export async function ensureMcp(env, resource) {
  const token = await managementToken(env)
  await ensureResource(env, token, resource, 'MCP (test)')
  const clientId = await ensureApp(env, token, {
    name: 'AI assistants (test)',
    type: 'Native',
    redirectUris: MCP_REDIRECT_URIS,
  })
  return { clientId }
}

/**
 * The device-flow application (RFC 8628) for MCP clients without a browser:
 * a Native one with `isDeviceFlow`, which Logto lets set only at creation,
 * so an existing application of that name without it is an error, not
 * something to repair.
 */
export async function ensureMcpDevice(env) {
  const token = await managementToken(env)
  const name = 'AI assistants without a browser (test)'
  const apps = await api(env, token, 'GET', `/applications?search=${encodeURIComponent(name)}`)
  const found = apps.find((a) => a.name === name && a.type === 'Native')
  if (found) {
    if (!found.customClientMetadata?.isDeviceFlow) {
      throw new Error(`"${name}" exists without device flow: delete it in Logto`)
    }
    return { clientId: found.id }
  }
  const created = await api(env, token, 'POST', '/applications', {
    name,
    type: 'Native',
    oidcClientMetadata: { redirectUris: [], postLogoutRedirectUris: [] },
    customClientMetadata: { isDeviceFlow: true },
  })
  return { clientId: created.id }
}

/** Claude's (web, desktop, mobile) return address, then Claude Code's. */
export const MCP_REDIRECT_URIS = [
  'https://claude.ai/api/mcp/auth_callback',
  'http://localhost:33418/callback',
]
