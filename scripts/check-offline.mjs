// Checks in the installed Chrome that the web app opens without a connection,
// and how it gets from one build to the next. About half a minute.
//
//   pnpm check:offline                  (makes the builds it needs itself)
//   pnpm check:offline --dist <folder>  (that build as the first one)
//
// It serves the builds as deploy/railway/web/Caddyfile does, signed in with a
// made-up session in a browser profile of its own, and no request leaves this
// computer. "Offline" means that the server is
// really gone, not that the browser pretends.
//
// Exits with 1 and says what went wrong. What should happen: docs/web-app.md.
import { chromium } from 'playwright-core'
import { build } from 'vite'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: { dist: { type: 'string' }, port: { type: 'string', default: '1432' } },
})
const PORT = Number(values.port)
const BASE = `http://localhost:${PORT}`
const { slug } = JSON.parse(fs.readFileSync('src/config/app-identity.json', 'utf8'))
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'check-offline-'))

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

/** A production build in a folder of its own, with a build id of its own. */
async function makeBuild(name, plugins = []) {
  const outDir = path.join(work, name)
  await build({ logLevel: 'error', plugins, build: { outDir, emptyOutDir: true } })
  return outDir
}

/** A build whose browser database has one table more. */
const otherSchema = {
  name: 'other-schema',
  enforce: 'pre',
  load(id) {
    if (!/schema\.sql\?raw$/.test(id)) return null
    const sql = fs.readFileSync(id.replace('?raw', ''), 'utf8')
    return `export default ${JSON.stringify(`${sql}\nCREATE TABLE IF NOT EXISTS check_offline (id TEXT);\n`)}`
  },
}

/** Serves `dist` until `stop()`. */
async function serve(dist) {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, BASE)
    const file = path.join(dist, pathname)
    const found = pathname !== '/' && fs.existsSync(file) && fs.statSync(file).isFile()
    const asset = pathname.startsWith('/assets/')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    // assets too: the browser's own cache must not stand in for the worker's
    res.setHeader('Cache-Control', asset ? 'no-store' : 'no-cache')
    if (!found && asset) return res.writeHead(404).end()
    const sent = found ? file : path.join(dist, 'index.html')
    res.setHeader('Content-Type', TYPES[path.extname(sent)] ?? 'application/octet-stream')
    res.end(fs.readFileSync(sent))
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(PORT, resolve))
  return async function stop() {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}

const entryOf = (dist) =>
  /src="(\/assets\/main-[^"]+\.js)"/.exec(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'))[1]

function check(ok, what) {
  if (!ok) throw new Error(what)
  console.log(`  ok   ${what}`)
}

async function openBrowser() {
  const context = await chromium.launchPersistentContext(path.join(work, 'chrome'), {
    channel: 'chrome',
    headless: true,
    locale: 'en-US',
    viewport: { width: 1280, height: 900 },
    // no request leaves this computer
    args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'],
  })
  await context.addInitScript((key) => {
    const made = {
      endpoint: 'https://auth.invalid',
      clientId: 'check',
      subject: 'check-user',
      email: null,
      name: 'Check',
      refreshToken: 'none',
      resource: 'https://api.invalid',
      apiUrl: 'https://api.invalid',
    }
    localStorage.setItem(key, JSON.stringify(made))
  }, `${slug}.web.session`)
  return context
}

/** Opens `route` in a new tab, runs `look` on it, and closes it. Files that failed fail it. */
async function visit(context, route, look) {
  const page = await context.newPage()
  const failed = []
  page.on('requestfailed', (r) => r.url().startsWith(`${BASE}/assets/`) && failed.push(r.url()))
  page.on(
    'response',
    (r) => r.url().startsWith(`${BASE}/assets/`) && r.status() !== 200 && failed.push(r.url()),
  )
  try {
    await page.goto(BASE + route, { waitUntil: 'commit' })
    const result = await look(page)
    if (failed.length) throw new Error(`files that did not load: ${failed.join(', ')}`)
    return result
  } catch (err) {
    const shot = path.join(os.tmpdir(), 'check-offline.png')
    await page.screenshot({ path: shot }).catch(() => undefined)
    throw new Error(`${route}: ${err.message}\n(screenshot: ${shot})`, { cause: err })
  } finally {
    await page.close()
  }
}

/**
 * Waits until the worker has kept the page of the build with this entry script.
 * A loop here: `waitForFunction` does not wait for a promise.
 */
async function kept(page, entry) {
  const done = () =>
    page.evaluate(async (src) => {
      const registration = await navigator.serviceWorker.getRegistration()
      if (registration?.active?.state !== 'activated' || registration.installing) return false
      const answer = await (await caches.open('app-files')).match('/index.html')
      return !!answer && (await answer.text()).includes(src)
    }, entry)
  for (let i = 0; i < 240; i++) {
    if (await done()) return
    await page.waitForTimeout(250)
  }
  throw new Error('the service worker did not keep the app within a minute')
}

const runs = (page, entry) =>
  page.evaluate((src) => !!document.querySelector(`script[src="${src}"]`), entry)

const heading = (page, name) =>
  page.getByRole('heading', { level: 1, name }).waitFor({ timeout: 30_000 })

async function addClient(page, name) {
  await page.fill('[data-test="client-name-input"]', name, { timeout: 30_000 })
  await page.click('[data-test="client-create"]')
  await page.waitForURL((url) => url.pathname !== '/clients/new')
}

const seesClient = (page, name) =>
  page.locator('[data-test="client-row"]', { hasText: name }).waitFor({ timeout: 30_000 })

async function main() {
  console.log('building …')
  const first = values.dist ? path.resolve(values.dist) : await makeBuild('first')
  const second = await makeBuild('second')
  const third = await makeBuild('third', [otherSchema])
  const context = await openBrowser()
  let stop = async () => undefined
  try {
    stop = await serve(first)
    console.log('the first visit, online')
    await visit(context, '/', async (page) => {
      await page.waitForSelector('[data-test="app-shell"]', { timeout: 60_000 })
      await kept(page, entryOf(first))
      check(true, 'the app keeps its files')
    })

    console.log('without a server')
    await stop()
    await visit(context, '/clients/new', async (page) => {
      await addClient(page, 'Made offline')
      check(await page.evaluate(() => crossOriginIsolated), 'the page is cross-origin isolated')
      check(true, 'a page never opened before opens, and a client can be added')
    })
    await visit(context, '/clients', async (page) => {
      await seesClient(page, 'Made offline')
      check(true, 'the client is there after a fresh start')
    })
    for (const [route, name] of [
      ['/calendar', 'Calendar'],
      ['/notes', 'Notes'],
    ]) {
      await visit(context, route, (page) => heading(page, name))
      check(true, `${route} opens`)
    }
    await visit(context, '/settings', (page) =>
      page.waitForSelector('[data-test="settings-modal"]', { timeout: 30_000 }),
    )
    check(true, '/settings opens')

    console.log('a new build')
    stop = await serve(second)
    await visit(context, '/clients', async (page) => {
      await seesClient(page, 'Made offline')
      check(await runs(page, entryOf(second)), 'the first load shows it')
      await kept(page, entryOf(second))
      const old = await page.evaluate(
        async (src) => !!(await (await caches.open('app-files')).match(src)),
        entryOf(first),
      )
      check(!old, 'the files of the build before are gone')
    })
    await stop()
    await visit(context, '/clients', async (page) => {
      await seesClient(page, 'Made offline')
      check(await runs(page, entryOf(second)), 'without a server it opens too')
    })

    console.log('a new build with another database schema, first opened without a server')
    stop = await serve(second)
    await visit(context, '/clients', async (page) => {
      await seesClient(page, 'Made offline')
      await stop()
      stop = await serve(third) // the deploy, while the app is open
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update())
      await kept(page, entryOf(third))
    })
    await stop()
    await visit(context, '/clients', async (page) => {
      await page.waitForSelector('[data-test="upgrade-connect"]', { timeout: 30_000 })
      check(await runs(page, entryOf(third)), 'the new build says that it needs a connection')
      stop = await serve(third)
      // its API does not exist, so the waiting client cannot go up: the next question
      await page.waitForSelector('[data-test="upgrade-error"]', { timeout: 60_000 })
      check(true, 'with one it goes on by itself, and the waiting change is still there')
    })
    console.log('\nThe app opens without a connection.')
  } finally {
    await context.close()
    await stop().catch(() => undefined)
  }
}

try {
  await main()
} catch (err) {
  console.error(`\nFAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
