// Signs a test user in to the MCP server the way an AI client does, against
// the local Logto, and calls a few tools with the token. Prints each step as
// PASS or FAIL and exits non-zero on any FAIL. See "Checking the MCP sign-in"
// in docs/testing-sync.md.
//
//   MCP_URL=http://localhost:18080/mcp node scripts/sync-pair/mcp-check.mjs
//
// The API at MCP_URL must run with MCP_RESOURCE set to exactly MCP_URL.
import { createHash, randomBytes } from 'node:crypto'
import { chromium } from 'playwright-core'
import { loadEnv } from './env.mjs'
import { ensureMcp, MCP_REDIRECT_URIS, prepareLogto } from './logto.mjs'
import { loginAtLogto } from './signin.mjs'

const env = loadEnv()
const mcpUrl = process.env.MCP_URL ?? 'http://localhost:18080/mcp'
// Claude Code's fixed return address: nothing listens there, the browser is
// stopped on the way and the code read off it.
const redirectUri = MCP_REDIRECT_URIS[1]

let failed = 0
let rpcId = 0
function info(step, detail) {
  console.log(`INFO  ${step}  ${detail}`)
}

function report(ok, step, detail = '') {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? `  ${detail}` : ''}`)
  return ok
}

async function step(name, run) {
  try {
    const detail = await run()
    report(true, name, detail)
    return true
  } catch (err) {
    report(false, name, err.message)
    return false
  }
}

function expect(ok, message) {
  if (!ok) throw new Error(message)
}

await prepareLogto(env)
const { clientId } = await ensureMcp(env, mcpUrl)
console.log(`MCP ${mcpUrl}, client ${clientId}\n`)

const auth = { issuer: null, authorizationEndpoint: null, tokenEndpoint: null, scope: '' }
await step('discovery: 401 → metadata → authorization server', () => discover())
const discovered = auth.authorizationEndpoint !== null
if (!discovered) auth.authorizationEndpoint = `${env.logtoUrl}/oidc/auth`

for (const uri of MCP_REDIRECT_URIS) {
  await step(`Logto accepts the return address ${uri}`, () => probeRedirect(uri))
}

// As an AI client may sign in: no consent prompt. Logto then drops
// `offline_access` for a Native application, so no refresh token comes;
// shown, not failed, as the client decides it.
let accessToken = null
await step('sign-in: code flow with PKCE, no prompt', async () => {
  expect(discovered, 'no token endpoint discovered')
  const signedIn = await signIn()
  accessToken = signedIn.access_token
  const refresh = signedIn.refresh_token ? 'issued' : 'not issued'
  info('refresh token without prompt=consent', `${refresh}; expires_in ${signedIn.expires_in}`)
  return `scope "${auth.scope}"; got ${Object.keys(signedIn).join(', ')}`
})
// A client that asks as OpenID Connect requires gets one.
await step('sign-in with prompt=consent brings a refresh token', async () => {
  expect(discovered, 'no token endpoint discovered')
  const signedIn = await signIn({ prompt: 'consent' })
  expect(signedIn.refresh_token, `none: ${Object.keys(signedIn).join(', ')}`)
  return 'issued'
})

if (accessToken) {
  await step('access token is a JWT for the MCP resource', () => checkJwt(accessToken))
  await step('MCP initialize', async () => {
    const r = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'mcp-check', version: '1' },
    })
    return `server ${r.serverInfo?.name} ${r.serverInfo?.version}, protocol ${r.protocolVersion}`
  })
  await step('MCP tools/list', async () => {
    const r = await rpc('tools/list', {})
    return r.tools.map((t) => t.name).join(', ')
  })
  await step('MCP list_projects', () => callTool('list_projects', {}))
  await step('MCP get_running_timers', () => callTool('get_running_timers', {}))
  const syncApis = [...new Set([new URL(mcpUrl).origin, env.apiUrl])]
  for (const api of syncApis) {
    await step(`${api}/sync/status refuses the MCP token`, async () => {
      const res = await fetch(`${api}/sync/status`, {
        headers: { authorization: `Bearer ${accessToken}` },
      })
      expect(res.status === 401, `answered ${res.status}`)
      return '401'
    })
  }
} else {
  report(false, 'MCP calls', 'skipped: no access token')
}

console.log(`\n${failed === 0 ? 'All steps passed.' : `${failed} step(s) failed.`}`)
process.exit(failed === 0 ? 0 : 1)

/** The way an MCP client finds the sign-in: from the 401 alone. */
async function discover() {
  const res = await fetch(mcpUrl, { method: 'POST' })
  expect(res.status === 401, `/mcp without a token answered ${res.status}`)
  const challenge = res.headers.get('www-authenticate') ?? ''
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1]
  expect(metadataUrl, `no resource_metadata in WWW-Authenticate: ${challenge}`)
  const metadata = await (await fetch(metadataUrl)).json()
  expect(metadata.resource === mcpUrl, `metadata names resource ${metadata.resource}`)
  // As MCP clients choose (SEP-2207): the scopes the metadata lists, plus
  // `offline_access` if the provider offers it and the list is not empty.
  const scopes = metadata.scopes_supported ?? []
  expect(scopes.length > 0, 'metadata lists no scopes: a client would ask for none')
  const issuer = metadata.authorization_servers?.[0]
  expect(issuer, 'metadata names no authorization server')
  // RFC 8414 first, then OIDC discovery both ways, as MCP clients try them.
  const { origin, pathname } = new URL(issuer)
  const path = pathname.replace(/\/$/, '')
  const candidates = [
    `${origin}/.well-known/oauth-authorization-server${path}`,
    `${origin}/.well-known/openid-configuration${path}`,
    `${origin}${path}/.well-known/openid-configuration`,
  ]
  for (const [i, url] of candidates.entries()) {
    const found = await fetch(url).catch(() => null)
    if (!found?.ok) continue
    const doc = await found.json().catch(() => null)
    if (!doc?.authorization_endpoint) continue
    auth.issuer = doc.issuer
    auth.authorizationEndpoint = doc.authorization_endpoint
    auth.tokenEndpoint = doc.token_endpoint
    const offline = doc.scopes_supported?.includes('offline_access') ? ['offline_access'] : []
    auth.scope = [...scopes, ...offline].join(' ')
    return `issuer ${doc.issuer}; discovery answered at form ${i + 1} (${url})`
  }
  throw new Error(`no discovery document at ${candidates.join(', ')}`)
}

function authorizeUrl(uri, extra = {}) {
  const url = new URL(auth.authorizationEndpoint)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: uri,
    response_type: 'code',
    scope: auth.scope,
    resource: mcpUrl,
    ...extra,
  }).toString()
  return url.href
}

/** Accepted: Logto sends the browser on to its sign-in page. */
async function probeRedirect(uri) {
  const challenge = createHash('sha256').update(randomBytes(32)).digest('base64url')
  const res = await fetch(
    authorizeUrl(uri, { code_challenge: challenge, code_challenge_method: 'S256' }),
    { redirect: 'manual' },
  )
  const location = res.headers.get('location') ?? ''
  const body = res.status >= 300 && res.status < 400 ? '' : await res.text()
  expect(res.status === 303, `answered ${res.status} ${location || body.slice(0, 200)}`)
  expect(!location.startsWith(uri), `sent straight back: ${location}`)
  expect(!/error=/.test(location), `refused: ${location}`)
  return `303 → ${new URL(location, env.logtoUrl).pathname}`
}

async function signIn(extra = {}) {
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(16).toString('base64url')
  const url = authorizeUrl(redirectUri, {
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state,
    ...extra,
  })
  const callback = await callbackFromBrowser(url)
  expect(callback.searchParams.get('state') === state, 'state mismatch')
  const error = callback.searchParams.get('error')
  expect(!error, `Logto refused: ${error} ${callback.searchParams.get('error_description') ?? ''}`)
  const res = await fetch(auth.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: callback.searchParams.get('code'),
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource: mcpUrl,
    }),
  })
  const body = await res.json()
  expect(res.ok, `token endpoint ${res.status}: ${JSON.stringify(body)}`)
  return body
}

async function callbackFromBrowser(url) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    let callback = null
    await page.route(`${new URL(redirectUri).origin}/**`, (route) => {
      callback = new URL(route.request().url())
      return route.fulfill({ status: 200, body: 'ok' })
    })
    await page.goto(url)
    if (!callback) await loginAtLogto(env, page)
    for (let i = 0; i < 60 && !callback; i++) await page.waitForTimeout(500)
    expect(callback, 'Logto did not send the browser back: is the user set up?')
    return callback
  } finally {
    await browser.close()
  }
}

/** Decoded, not verified: the server verifies it on every call below. */
function checkJwt(token) {
  const parts = token.split('.')
  expect(parts.length === 3, `opaque token (${parts.length} part(s))`)
  const header = JSON.parse(Buffer.from(parts[0], 'base64url'))
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url'))
  const shown = `alg ${header.alg}, aud ${JSON.stringify(claims.aud)}, iss ${claims.iss}, sub ${claims.sub}, scope ${JSON.stringify(claims.scope ?? null)}`
  const aud = [claims.aud].flat()
  expect(aud.includes(mcpUrl), `wrong audience: ${shown}`)
  expect(claims.iss === auth.issuer, `wrong issuer: ${shown}`)
  return shown
}

async function rpc(method, params) {
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  })
  const text = await res.text()
  expect(res.ok, `${method}: ${res.status} ${text.slice(0, 300)}`)
  const body = JSON.parse(text)
  expect(!body.error, `${method}: ${JSON.stringify(body.error)}`)
  return body.result
}

async function callTool(name, args) {
  const result = await rpc('tools/call', { name, arguments: args })
  const raw = result.content?.map((c) => c.text ?? '').join('') ?? ''
  expect(!result.isError, `tool error: ${raw}`)
  const text = oneLine(raw)
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

function oneLine(text) {
  try {
    return JSON.stringify(JSON.parse(text))
  } catch {
    return text
  }
}
