// Signs the test user in to the MCP server the way a client without a
// browser does (device flow, RFC 8628), against the local Logto, and calls
// a tool with the token. The confirming at Logto, which a person does on any
// device, is done by a headless browser here. Prints each step as PASS, FAIL
// or INFO and exits non-zero on any FAIL. See "Checking the MCP sign-in
// without a browser" in docs/testing-sync.md.
//
//   MCP_URL=http://localhost:8080/mcp node scripts/sync-pair/mcp-device-check.mjs
//
// The API at MCP_URL must run with MCP_RESOURCE set to exactly MCP_URL.
import { chromium } from 'playwright-core'
import { loadEnv } from './env.mjs'
import { ensureMcp, ensureMcpDevice, prepareLogto } from './logto.mjs'
import { loginAtLogto } from './signin.mjs'

const env = loadEnv()
const mcpUrl = process.env.MCP_URL ?? 'http://localhost:18080/mcp'
const GRANT = 'urn:ietf:params:oauth:grant-type:device_code'

let failed = 0
function report(kind, step, detail = '') {
  if (kind === 'FAIL') failed++
  console.log(`${kind.padEnd(4)}  ${step}${detail ? `  ${detail}` : ''}`)
}
async function step(name, run) {
  try {
    report('PASS', name, await run())
    return true
  } catch (err) {
    report('FAIL', name, err.message)
    return false
  }
}
function expect(ok, message) {
  if (!ok) throw new Error(message)
}

await prepareLogto(env)
const { clientId: browserClientId } = await ensureMcp(env, mcpUrl)
const { clientId } = await ensureMcpDevice(env)
console.log(`MCP ${mcpUrl}, device client ${clientId}\n`)

const oidc = await (await fetch(`${env.logtoUrl}/oidc/.well-known/openid-configuration`)).json()
const scope = 'openid offline_access'
let device = null
let first = null
let refreshed = null

await step('discovery names a device authorization endpoint', async () => {
  expect(oidc.device_authorization_endpoint, 'none in the discovery document')
  return oidc.device_authorization_endpoint
})

await step('the browser sign-in application refuses the device flow', async () => {
  const res = await deviceAuth(browserClientId)
  expect(res.status === 400, `answered ${res.status}`)
  return (await res.json()).error_description
})

await step('device authorization: a user code and a page to confirm it on', async () => {
  const res = await deviceAuth(clientId)
  device = await res.json()
  expect(res.ok, `${res.status}: ${JSON.stringify(device)}`)
  expect(device.verification_uri_complete, 'no verification_uri_complete')
  return `code ${device.user_code} at ${device.verification_uri}; expires_in ${device.expires_in}, interval ${device.interval ?? '(none)'}`
})

if (device?.device_code) {
  await step('before confirming, the token endpoint says authorization_pending', async () => {
    const body = await (await token({ grant_type: GRANT, device_code: device.device_code })).json()
    expect(body.error === 'authorization_pending', JSON.stringify(body))
    return body.error
  })
  await step('the user confirms the code at Logto', () => confirm(device.verification_uri_complete))
  await step('polling brings the tokens, with a refresh token', async () => {
    first = await poll(device, { resource: mcpUrl })
    expect(first.refresh_token, `no refresh token: ${Object.keys(first).join(', ')}`)
    return `got ${Object.keys(first).join(', ')}; scope "${first.scope}"`
  })
}

if (first) {
  // `resource` on the device authorization alone gives an opaque token;
  // sent again with the code, the first token is already the MCP one.
  await step('the first access token is a JWT for the MCP address', async () => {
    const aud = jwtAudience(first.access_token)
    expect(aud.includes(mcpUrl), aud)
    return aud
  })
  await step('a refresh with resource brings a JWT for the MCP address', async () => {
    const res = await token({
      grant_type: 'refresh_token',
      refresh_token: first.refresh_token,
      resource: mcpUrl,
    })
    refreshed = await res.json()
    expect(res.ok, `${res.status}: ${JSON.stringify(refreshed)}`)
    const aud = jwtAudience(refreshed.access_token)
    expect(aud.includes(mcpUrl), aud)
    return `${aud}; expires_in ${refreshed.expires_in}`
  })
}

if (refreshed) {
  await step('MCP list_projects with that token', () => listProjects(refreshed.access_token))
  // Shown, not judged: whether Logto rotates is its setting, and a client
  // keeps whichever refresh token came last either way.
  const reused = await token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })
  const rotated = refreshed.refresh_token && refreshed.refresh_token !== first.refresh_token
  report(
    'INFO',
    'refresh token rotation',
    `new one ${rotated ? 'issued' : 'not issued'}; the old one answers ${reused.status}`,
  )
}

console.log(`\n${failed === 0 ? 'All steps passed.' : `${failed} step(s) failed.`}`)
process.exit(failed === 0 ? 0 : 1)

function deviceAuth(client) {
  return fetch(oidc.device_authorization_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client, scope, resource: mcpUrl }),
  })
}

function token(params) {
  return fetch(oidc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, ...params }),
  })
}

async function poll({ device_code, interval = 5 }, extra = {}) {
  for (let i = 0; i < 24; i++) {
    const res = await token({ grant_type: GRANT, device_code, ...extra })
    const body = await res.json()
    if (res.ok) return body
    expect(['authorization_pending', 'slow_down'].includes(body.error), JSON.stringify(body))
    await new Promise((r) => setTimeout(r, interval * 1000))
  }
  throw new Error('no token after two minutes')
}

/** What a person does: open the page, sign in, confirm. */
async function confirm(url) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(url)
    // The code is filled in from the address; Logto may ask to confirm it.
    const submit = page.locator('button[type="submit"]')
    if (!(await page.locator('input[name="identifier"]').isVisible())) {
      await submit.first().click()
    }
    await loginAtLogto(env, page)
    await page
      .waitForURL(/\/device\/(success|complete)|success/i, { timeout: 30_000 })
      .catch(async () => {
        const shot = `${process.cwd()}/device-check-failure.png`
        await page.screenshot({ path: shot, fullPage: true })
        throw new Error(`no success page; at ${page.url()}, screenshot ${shot}`)
      })
    return new URL(page.url()).pathname
  } finally {
    await browser.close()
  }
}

/** Decoded, not verified: the server verifies it in the call that follows. */
function jwtAudience(accessToken) {
  const parts = accessToken.split('.')
  if (parts.length !== 3) return `opaque (${accessToken.length} characters)`
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url'))
  return `JWT, aud ${JSON.stringify(claims.aud)}, sub ${claims.sub}`
}

async function listProjects(accessToken) {
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: {} },
    }),
  })
  const text = await res.text()
  expect(res.ok, `${res.status} ${text.slice(0, 300)}`)
  const body = JSON.parse(text)
  expect(!body.error && !body.result?.isError, text.slice(0, 300))
  return `${res.status}, ${text.length} bytes`
}
