// Phone layout audit: opens every page of the web app at a phone's width and
// reports each one that is wider than the screen (it would scroll sideways).
//
//   pnpm exec vite                                   (in another terminal)
//   node scripts/responsive-audit.mjs                (390 and 360 px)
//   node scripts/responsive-audit.mjs --width 375 --shots out/phone
//
// Options:
//   --url <address>   the dev server (default http://localhost:1420)
//   --width <px>      one width instead of both; may be given more than once
//   --shots <folder>  also save a full-length screenshot of each page there
//
// It runs signed out, on the demo data (`?seed`, "Try it out"), in the
// installed Chrome. Exits with 1 when any page is too wide.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:1420' },
    width: { type: 'string', multiple: true },
    shots: { type: 'string' },
  },
})
const widths = (values.width ?? ['390', '360']).map(Number)
const HEIGHT = 844

/** Every route, with the ids of the first demo client, project, workspace and task filled in. */
function routesFor(ids) {
  const now = new Date()
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const settings = [
    'general',
    'account',
    'appearance',
    'backup',
    'clients',
    'danger',
    'data',
    'datetime',
    'import',
    'indicators',
    'integrations',
    'keymap',
    'tags',
    'tasks',
    'tracking',
    'workspaces',
  ]
  return [
    '/',
    '/dashboard',
    '/done',
    '/history',
    '/calendar',
    '/issues',
    '/report',
    `/report/${month}`,
    `/invoice/${ids.client}/${month}`,
    '/clients',
    '/clients/new',
    '/client',
    `/client/${ids.client}/edit`,
    `/project/${ids.project}/edit`,
    `/task/${ids.task}/edit`,
    `/workspace/${ids.workspace}/edit`,
    '/workspaces/new',
    '/settings',
    ...settings.map((s) => `/settings/${s}`),
  ]
}

/** Runs in the page: the first ids of each list, read from the Pinia stores. */
function readIds() {
  const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
  const first = (name) => {
    const s = stores.get(name)
    return (s?.items ?? s?.all ?? s?.tasks ?? [])[0]?.id
  }
  return {
    client: first('clients'),
    project: first('projects'),
    workspace: first('workspaces'),
    // the task list loads per project; the lookup holds every task seen so far
    task: first('tasks') ?? [...(stores.get('tasks')?.lookup?.values() ?? [])][0]?.id,
  }
}

/**
 * Runs in the page: the visible elements that reach past either side of the
 * screen. One inside a box that clips or scrolls sideways, and that box
 * itself fits, is fine: that is a scroller doing its job.
 */
function measure() {
  const vw = window.innerWidth
  const offenders = []
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    if (el.closest('.sidebar.drawer:not(.open)')) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    if (r.right <= vw + 1 && r.left >= -1) continue
    let clipped = false
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === 'visible') continue
      const ar = a.getBoundingClientRect()
      if (ar.right <= vw + 1 && ar.left >= -1) {
        clipped = true
        break
      }
    }
    if (clipped) continue
    const classes = typeof el.className === 'string' ? el.className.trim().split(/\s+/) : []
    const name = [el.tagName.toLowerCase(), ...classes.slice(0, 3)].join('.')
    offenders.push(
      `${name}${el.dataset.test ? `[${el.dataset.test}]` : ''} ${Math.round(r.left)}..${Math.round(r.right)}`,
    )
  }
  const scroller = document.querySelector('.page-scroll')
  return {
    path: location.pathname,
    tooWide: offenders.slice(0, 5),
    height: scroller ? scroller.scrollHeight : document.documentElement.scrollHeight,
  }
}

const browser = await chromium.launch({ channel: 'chrome' })
let failures = 0
try {
  for (const width of widths) {
    const page = await browser.newPage({
      viewport: { width, height: HEIGHT },
      hasTouch: true,
      isMobile: true,
    })
    // a fresh dev server bundles its dependencies on the first visit, which is slow
    await page.goto(`${values.url}/?seed`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.click('[data-test="demo-welcome-try"]', { timeout: 120_000 })
    await page.waitForTimeout(2500)
    const ids = await page.evaluate(readIds)

    console.log(`\n${width} px`)
    for (const route of routesFor(ids)) {
      await page.setViewportSize({ width, height: HEIGHT })
      await page.evaluate(
        (r) => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(r),
        route,
      )
      await page.waitForTimeout(900)
      const info = await page.evaluate(measure)
      const ok = info.tooWide.length === 0
      if (!ok) failures++
      console.log(
        `  ${ok ? 'ok  ' : 'WIDE'} ${route}${info.path !== route ? ` (-> ${info.path})` : ''}`,
      )
      for (const o of info.tooWide) console.log(`         ${o}`)

      if (values.shots) {
        fs.mkdirSync(values.shots, { recursive: true })
        const name = route.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'tasks'
        await page.setViewportSize({
          width,
          height: Math.min(Math.max(HEIGHT, info.height + 220), 5000),
        })
        await page.waitForTimeout(300)
        await page.screenshot({ path: path.join(values.shots, `${width}-${name}.png`) })
      }
    }
    await page.close()
  }
} finally {
  await browser.close()
}
console.log(failures === 0 ? '\nEvery page fits.' : `\n${failures} page(s) too wide.`)
process.exit(failures === 0 ? 0 : 1)
