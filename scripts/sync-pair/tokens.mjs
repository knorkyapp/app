// Signs a test user in to the local Logto straight from a script — no app
// running — and shows what Logto sends back, then what a refresh sends back.
// For checking how the provider behaves, e.g. which claims an id token
// carries. See "Signing in without an app" in docs/testing-sync.md.
//
//   node scripts/sync-pair/tokens.mjs            as synctest
//   node scripts/sync-pair/tokens.mjs synctest2  as another test user
import { createHash, randomBytes } from 'node:crypto'
import { chromium } from 'playwright-core'
import { loadEnv } from './env.mjs'
import { prepareLogto } from './logto.mjs'
import { loginAtLogto } from './signin.mjs'

const SCOPES = 'openid profile email offline_access'

const env = loadEnv()
const username = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? env.username
const { webClientId } = await prepareLogto(env, [username])

// The web test application, so its registered return address is used. Nothing
// listens there: the browser is stopped on the way and the code read off it.
const redirectUri = `${env.webUrl}/auth/callback`
const verifier = randomBytes(32).toString('base64url')
const state = randomBytes(16).toString('base64url')

const authorize = new URL(`${env.logtoUrl}/oidc/auth`)
authorize.search = new URLSearchParams({
  client_id: webClientId,
  redirect_uri: redirectUri,
  response_type: 'code',
  scope: SCOPES,
  resource: env.apiUrl,
  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  code_challenge_method: 'S256',
  state,
  prompt: 'consent',
}).toString()

const code = await codeFromBrowser(authorize.href)
const signedIn = await token({
  grant_type: 'authorization_code',
  client_id: webClientId,
  code,
  redirect_uri: redirectUri,
  code_verifier: verifier,
})
show('Sign-in', signedIn)

const refreshed = await token({
  grant_type: 'refresh_token',
  client_id: webClientId,
  refresh_token: signedIn.refresh_token,
  resource: env.apiUrl,
  scope: SCOPES,
})
show('Refresh', refreshed)

async function codeFromBrowser(url) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    let callback = null
    await page.route(`${env.webUrl}/**`, (route) => {
      callback = new URL(route.request().url())
      return route.fulfill({ status: 200, body: 'ok' })
    })
    await page.goto(url)
    await loginAtLogto({ ...env, username }, page)
    for (let i = 0; i < 60 && !callback; i++) await page.waitForTimeout(500)
    if (!callback) throw new Error('Logto did not send the browser back: is the user set up?')
    if (callback.searchParams.get('state') !== state) throw new Error('state mismatch')
    const error = callback.searchParams.get('error')
    if (error)
      throw new Error(
        `Logto refused: ${error} ${callback.searchParams.get('error_description') ?? ''}`,
      )
    return callback.searchParams.get('code')
  } finally {
    await browser.close()
  }
}

async function token(form) {
  const res = await fetch(`${env.logtoUrl}/oidc/token`, {
    method: 'POST',
    // A single-page application's token requests must name its origin.
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: env.webUrl },
    body: new URLSearchParams(form),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`token endpoint ${res.status}: ${JSON.stringify(body)}`)
  return body
}

/** The response's fields, and the id token's claims decoded (not verified). */
function show(label, response) {
  const claims = response.id_token
    ? JSON.parse(Buffer.from(response.id_token.split('.')[1], 'base64url'))
    : null
  console.log(`\n${label}: ${Object.keys(response).join(', ')}`)
  console.log('id token claims:', claims ?? '(no id token)')
}
