// Responsive audit: opens every page of the app at narrow widths and reports
// each one that is wider than the screen (it would scroll sideways) or has
// controls lying on top of each other in its bars and setting rows.
//
//   pnpm exec vite                                   (in another terminal)
//   pnpm audit:phone                                 (390 and 360 px)
//   pnpm audit:phone --states                        (dialogs and problem states too)
//   pnpm audit:phone --width 320 --shots out/phone
//   pnpm audit:phone --cdp http://127.0.0.1:9333     (the running desktop app)
//
// Options:
//   --url <address>   the dev server (default http://localhost:1420)
//   --width <px>      one width instead of the defaults; may be given more than once
//   --shots <folder>  also save a screenshot of each page and state there
//   --states          also open the dialogs and problem states in responsive/states.mjs,
//                     and the desktop-only invoice form (responsive/invoice.mjs)
//   --only <text>     only the pages whose route and the states whose name contain this
//                     (may be given more than once; implies --states): no invoice form
//   --locale <code>   the browser's language, e.g. de-DE (default: the browser's own)
//   --a11y            also run axe-core (WCAG 2.x A/AA) on each page and state; critical
//                     and serious violations count as problems (each element is listed),
//                     the rest are only named
//   --cdp <address>   audit the desktop app instead, through WebView2's debug port
//
// The web run is signed out, on the demo data (`?seed`, "Try it out"), in the
// installed Chrome. For --states it fakes a sign-in, so it first blocks every
// request that would leave this computer.
//
// The desktop run (--cdp) works on the user's real data: it only opens pages,
// never seeds or fakes anything, and refuses --states. Start the app with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 pnpm tauri dev
// It narrows the page by emulation (default 440 px, the window's minimum
// width, and 560 px) and lifts it again at the end.
//
// Exits with 1 on any problem, or when a state could not be opened.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { go, measure, overlaps, readIds, setState } from './responsive/inPage.mjs'
import { isBlocking, runAxe } from './responsive/axe.mjs'
import { STATES } from './responsive/states.mjs'
import { fakeDesktopInvoicing, fakeLexwareContact, INVOICE_STATES } from './responsive/invoice.mjs'

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:1420' },
    width: { type: 'string', multiple: true },
    shots: { type: 'string' },
    states: { type: 'boolean', default: false },
    only: { type: 'string', multiple: true },
    locale: { type: 'string' },
    a11y: { type: 'boolean', default: false },
    cdp: { type: 'string' },
  },
})
// --only picks states, so it needs them
if (values.only) values.states = true
if (values.cdp && values.states) {
  console.error('--states fakes data and sign-in; it never runs against the desktop app.')
  process.exit(2)
}
const widths = (values.width ?? (values.cdp ? ['440', '560'] : ['390', '360'])).map(Number)
const HEIGHT = 844
const SETTLE_MS = 900

/** Every route, with the ids of the first client, project, workspace and task filled in. */
function routesFor(ids) {
  const now = new Date()
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const today = `${month}-${String(now.getDate()).padStart(2, '0')}`
  const settings = [
    'general',
    'account',
    'ai',
    'mcp',
    'ai-chat',
    'api',
    'appearance',
    'backup',
    'danger',
    'data',
    'datetime',
    'import',
    'integrations',
    'linear',
    'github',
    'lexware',
    'sevdesk',
    'easybill',
    'keymap',
    'tags',
    'sync',
    'tracking',
    'workspaces',
  ]
  return [
    '/',
    '/reports',
    `/reports?client=${ids.client}`,
    '/done',
    '/history',
    '/calendar',
    '/dashboard',
    '/my-day',
    '/notes',
    '/ai-chat',
    '/day-review',
    `/day-review?day=${today}`,
    '/?panel=day-review',
    '/?panel=notes',
    '/issues',
    '/sync',
    '/reports/detailed',
    `/reports/${month}`,
    `/invoice/${ids.client}/${month}`,
    `/timesheet/${ids.client}/${month}`,
    '/clients',
    '/clients/new',
    `/client/${ids.client}/edit`,
    `/project/${ids.project}/edit`,
    `/task/${ids.task}/edit`,
    `/workspace/${ids.workspace}/edit`,
    '/workspaces/new',
    '/settings',
    ...settings.map((s) => `/settings/${s}`),
  ]
}

let failures = 0

function report(ok, label, details = []) {
  if (!ok) failures++
  console.log(`  ${ok ? 'ok  ' : 'BAD '} ${label}`)
  for (const d of details) console.log(`         ${d}`)
}

function shotPath(width, name) {
  fs.mkdirSync(values.shots, { recursive: true })
  const file = name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'tasks'
  return path.join(values.shots, `${width}-${file}.png`)
}

/** With --a11y: axe's violations on the page as it is now, under this label. */
async function auditA11y(page, label) {
  if (!values.a11y) return
  for (const v of await runAxe(page)) {
    console.log(`  a11y ${label}: ${v.id} (${v.impact}, ${v.nodes} nodes) ${v.help}`)
    if (!isBlocking(v)) continue
    failures++
    for (const t of v.targets) console.log(`         ${t}`)
  }
}

/** A screen as tall as the page's content, so one picture shows all of it. */
const fullHeight = (info) => Math.min(Math.max(HEIGHT, info.height + 220), 5000)

/** Opens each route at this width; `resize` sets the page's size. */
async function auditPages(page, width, resize) {
  const ids = await page.evaluate(readIds)
  const routes = routesFor(ids).filter(
    (route) => !values.only || values.only.some((text) => route.includes(text)),
  )
  for (const route of routes) {
    await resize(HEIGHT)
    await page.evaluate(go, route)
    await page.waitForTimeout(SETTLE_MS)
    const info = await page.evaluate(measure)
    info.tooWide.push(...(await page.evaluate(overlaps)))
    const moved = info.path !== route && !values.cdp ? ` (-> ${info.path})` : ''
    report(info.tooWide.length === 0, `${route}${moved}`, info.tooWide)
    await auditA11y(page, route)
    if (values.shots) {
      await resize(fullHeight(info))
      await page.waitForTimeout(300)
      await page.screenshot({ path: shotPath(width, route) })
    }
  }
}

/** Opens each state (responsive/states.mjs), then undoes it. */
async function auditStates(context, page, width, states) {
  let blocking = false
  // `$client` / `$project` in a state's route: the first client's / project's id
  const ids = await page.evaluate(readIds)
  for (const state of states) {
    if (state.signsIn && !blocking) {
      // the faked sign-in must never reach a real server
      await context.route(
        (url) => !['localhost', '127.0.0.1'].includes(url.hostname),
        (r) => r.abort(),
      )
      blocking = true
    }
    await page.evaluate(
      go,
      state.route.replace('$client', ids.client).replace('$project', ids.project),
    )
    await page.waitForTimeout(SETTLE_MS)
    const refused = []
    for (const s of state.set) {
      // `{ wait: ms }`: let the page finish what the settings before started
      if (s.wait) {
        await page.waitForTimeout(s.wait)
        continue
      }
      // `{ click }`, `{ fill, value }`, `{ waitFor }`: drive the page like a person, for a
      // state that has to be reached through the app (an open encrypted note)
      if (s.click || s.fill || s.waitFor) {
        const selector = s.click ?? s.fill ?? s.waitFor
        try {
          const target = page.locator(selector).first()
          if (s.waitFor) await target.waitFor({ timeout: 90_000 })
          else if (s.fill) await target.fill(s.value)
          else await target.click({ force: true })
        } catch (e) {
          refused.push(`${selector}: ${e.message.split('\n')[0]}`)
        }
        continue
      }
      const result = await page.evaluate(setState, s)
      if (result !== 'ok') refused.push(result)
    }
    await page.waitForTimeout(600)
    if (refused.length) {
      report(false, `${state.name}: could not open`, refused)
    } else {
      const info = await page.evaluate(measure)
      info.tooWide.push(...(await page.evaluate(overlaps)))
      report(info.tooWide.length === 0, state.name, info.tooWide)
      await auditA11y(page, state.name)
      if (values.shots) {
        await page.setViewportSize({ width, height: fullHeight(info) })
        await page.waitForTimeout(300)
        await page.screenshot({ path: shotPath(width, `state ${state.name}`) })
        await page.setViewportSize({ width, height: HEIGHT })
      }
    }
    for (const s of state.reset) await page.evaluate(setState, s)
    await page.waitForTimeout(300)
  }
}

/** Opens a fresh demo in `context`, at this width. */
async function openDemo(context) {
  const page = await context.newPage()
  // a fresh dev server bundles its dependencies on the first visit, which is slow
  await page.goto(`${values.url}/?seed`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.click('[data-test="demo-welcome-try"]', { timeout: 120_000 })
  await page.waitForTimeout(2500)
  return page
}

/** The invoice form, in a context of its own that fakes the desktop and a Lexware key. */
async function auditInvoice(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    hasTouch: true,
    isMobile: true,
  })
  try {
    const missed = await fakeDesktopInvoicing(context)
    const page = await openDemo(context)
    const ids = await page.evaluate(readIds)
    const route = routesFor(ids).find((r) => r.startsWith('/invoice/'))

    // the first visit: the client has no Lexware contact yet
    await page.evaluate(go, route)
    await page.waitForTimeout(SETTLE_MS)
    if (missed.size) {
      report(
        false,
        'invoice: could not fake the desktop',
        [...missed].map((p) => `${p} changed`),
      )
      return
    }
    const blocked = await page.evaluate(measure)
    blocked.tooWide.push(...(await page.evaluate(overlaps)))
    report(blocked.tooWide.length === 0, 'invoice: no Lexware contact', blocked.tooWide)
    if (values.shots) await page.screenshot({ path: shotPath(width, 'state invoice no contact') })

    const contact = await page.evaluate(fakeLexwareContact, ids.client)
    if (contact !== 'ok') return report(false, 'invoice: could not fake a contact', [contact])
    // the form reads the contact once, when it opens
    await page.evaluate(go, '/')
    await auditStates(
      context,
      page,
      width,
      INVOICE_STATES.map((s) => ({ ...s, route })),
    )
  } finally {
    await context.close()
  }
}

async function auditWeb() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    for (const width of widths) {
      const context = await browser.newContext({
        viewport: { width, height: HEIGHT },
        hasTouch: true,
        isMobile: true,
        ...(values.locale ? { locale: values.locale } : {}),
      })
      const page = await openDemo(context)

      console.log(`\n${width} px`)
      await auditPages(page, width, (height) => page.setViewportSize({ width, height }))
      if (values.states) {
        console.log(`\n${width} px, states`)
        await page.setViewportSize({ width, height: HEIGHT })
        const states = values.only
          ? STATES.filter((st) => values.only.some((text) => st.name.includes(text)))
          : STATES
        if (values.only && states.length === 0) throw new Error('--only matches no state')
        await auditStates(context, page, width, states)
      }
      await context.close()
      if (values.states && !values.only) await auditInvoice(browser, width)
    }
  } finally {
    await browser.close()
  }
}

async function auditDesktop() {
  const browser = await chromium.connectOverCDP(values.cdp)
  const page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => /^https?:/.test(p.url()))
  if (!page) throw new Error(`no app page at ${values.cdp}: is the desktop app still loading?`)
  const cdp = await page.context().newCDPSession(page)
  const startRoute = await page.evaluate(
    () =>
      document.querySelector('#app').__vue_app__.config.globalProperties.$router.currentRoute.value
        .fullPath,
  )
  try {
    for (const width of widths) {
      console.log(`\n${width} px (desktop)`)
      await auditPages(page, width, (height) =>
        cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 0,
          mobile: false,
        }),
      )
    }
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await page.evaluate(go, startRoute)
  }
}

await (values.cdp ? auditDesktop() : auditWeb())
console.log(failures === 0 ? '\nEverything fits.' : `\n${failures} problem(s).`)
process.exit(failures === 0 ? 0 : 1)
