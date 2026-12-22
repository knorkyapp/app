// How long the signed-in web app takes to open, on a large made-up account.
//
//   pnpm perf:startup                 (builds nothing: run `pnpm exec vite build` first)
//   pnpm perf:startup --runs 9
//   pnpm perf:startup --dist <folder>    (another build, to compare two)
//   pnpm perf:startup --dev http://localhost:1420   (the dev server; this is the default)
//   pnpm perf:startup --profile <folder>   (keep the filled database for the next time)
//
// It fills a browser database of its own with `src/dev/largeDemo.ts` (4 years:
// 5,000 tasks, 25,000 time entries, 1,000 notes), through the running dev
// server (`pnpm dev`), and then opens the production build in `dist/` on it. The
// sign-in is made up and every request that would leave this computer is
// blocked, so nothing is uploaded and the times hold no network: it is the
// offline start, the part the app itself is responsible for.
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: '7' },
    profile: { type: 'string' },
    port: { type: 'string', default: '1431' },
    dev: { type: 'string', default: 'http://localhost:1420' },
    dist: { type: 'string', default: 'dist' },
  },
})
const PORT = values.port
const BASE = `http://localhost:${PORT}`
const { slug } = JSON.parse(fs.readFileSync('src/config/app-identity.json', 'utf8'))
const profile = values.profile ?? fs.mkdtempSync(path.join(os.tmpdir(), 'perf-startup-'))
const seededMark = path.join(profile, 'seeded')

/** Serves the build in `dist/` until `stop()`; resolves once it answers. */
async function serveBuild() {
  const child = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--outDir',
      values.dist,
      '--port',
      PORT,
      '--strictPort',
    ],
    { stdio: 'ignore' },
  )
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('vite preview ended early')
    if (
      await fetch(BASE).then(
        (r) => r.ok,
        () => false,
      )
    )
      return () => child.kill()
    await new Promise((r) => setTimeout(r, 200))
  }
  child.kill()
  throw new Error('vite did not answer')
}

/**
 * The browser on this run's profile. `through`: the address that answers for
 * BASE. Filling and measuring must see one origin, or each would have a
 * database of its own; so the browser maps it to the dev server for the first.
 */
async function openBrowser(through) {
  const context = await chromium.launchPersistentContext(path.join(profile, 'chrome'), {
    channel: 'chrome',
    headless: true,
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
    args: through ? [`--host-resolver-rules=MAP localhost:${PORT} ${new URL(through).host}`] : [],
  })
  await context.route(
    (url) => url.hostname !== 'localhost',
    (route) => route.abort(),
  )
  await context.addInitScript((key) => {
    if (location.hostname !== 'localhost') return
    localStorage.setItem(
      key,
      JSON.stringify({
        endpoint: 'https://auth.invalid',
        clientId: 'perf',
        subject: 'perf-user',
        email: null,
        name: 'Perf',
        refreshToken: 'none',
        resource: 'https://api.invalid',
        apiUrl: 'https://api.invalid',
      }),
    )
  }, `${slug}.web.session`)
  return context
}

async function seed() {
  const answers = await fetch(values.dev).then(
    (r) => r.ok,
    () => false,
  )
  if (!answers) throw new Error(`no dev server at ${values.dev}: start one with \`pnpm dev\``)
  const context = await openBrowser(values.dev)
  try {
    const page = context.pages()[0] ?? (await context.newPage())
    await page.goto(BASE)
    await page.waitForSelector('[data-test="app-shell"]', { timeout: 60_000 })
    await page.evaluate(async () => {
      const [{ webRuntime }, { createSqlAdapter }, { txOver }, { seedLargeDemo }] =
        await Promise.all([
          import('/src/sync/web/webRuntime.ts'),
          import('/src/storage/sql/sqlAdapter.ts'),
          import('/src/storage/sql/executor.ts'),
          import('/src/dev/largeDemo.ts'),
        ])
      const { db } = await webRuntime()
      // one transaction for it all: one per row would take minutes
      await db.writeTransaction(async (tx) => {
        const bind = (p = []) => p.map((v) => (typeof v === 'boolean' ? Number(v) : v))
        const all = (sql, p) => tx.getAll(sql, bind(p))
        const run = async (sql, p) => (await tx.execute(sql, bind(p))).rowsAffected ?? 0
        const inTx = txOver(all, run)
        await seedLargeDemo(createSqlAdapter({ all, transaction: (fn) => fn(inTx) }, {}))
        // nothing waits to upload: a filled queue is not what is measured
        await tx.execute('DELETE FROM ps_crud')
      })
    })
  } finally {
    await context.close()
  }
  fs.writeFileSync(seededMark, '')
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]

/**
 * Notes when `selector` came on screen, the last time it did: a page that is
 * taken away and mounted again counts from the second time. Watched from
 * inside, as Playwright's own waiting looks only every few hundred ms.
 */
function watchFor(selector) {
  let there = false
  const look = () => {
    const now = [...document.querySelectorAll(selector)].some((el) => el.offsetParent !== null)
    if (now && !there) window.__shownAt = performance.now()
    if (!now) window.__shownAt = undefined
    there = now
  }
  new MutationObserver(look).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style'],
  })
}

/** Opens `route` afresh; ms until `selector` stands, and the page's JS heap then. */
async function open(context, route, selector) {
  const page = await context.newPage()
  try {
    await page.addInitScript(watchFor, selector)
    await page.goto(BASE + route, { waitUntil: 'commit' })
    // it stands once it has for a second and a half
    await page.waitForFunction(() => performance.now() - window.__shownAt > 1500, undefined, {
      timeout: 60_000,
      polling: 100,
    })
    return await page.evaluate(() => ({
      shown: window.__shownAt,
      heap: performance.memory.usedJSHeapSize / 1024 / 1024,
    }))
  } finally {
    await page.close()
  }
}

async function measure() {
  const stop = await serveBuild()
  const context = await openBrowser()
  try {
    // the client used last opens again; the first start picks one
    for (const [name, route, selector] of [
      ['tasks', '/', '.page .cards'],
      ['clients', '/clients', '.tracked-val'],
      ['reports', '/reports', '[data-test="overview-body"]'],
      ['notes', '/notes', '[data-test="note-card"]'],
    ]) {
      await open(context, route, selector) // warms the caches
      const runs = []
      for (let i = 0; i < Number(values.runs); i++) runs.push(await open(context, route, selector))
      const of = (key) => Math.round(median(runs.map((r) => r[key])))
      console.log(
        `${name.padEnd(8)} shown after ${String(of('shown')).padStart(5)} ms   heap ${of('heap')} MB`,
      )
    }
  } finally {
    await context.close()
    stop()
  }
}

try {
  if (!fs.existsSync(seededMark)) {
    console.log('filling the database …')
    await seed()
  }
  await measure()
} finally {
  if (!values.profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
}
