// The web app's service worker: with it the app opens without a connection.
// The web build writes it to /sw.js (vite.config.ts) with the list of its
// files filled in. Plain JavaScript, with nothing imported: it runs as it is.
// What is kept and why: docs/web-app.md.
//
// - A page comes from the server whenever that answers, so a deploy is seen on
//   the next load. The kept page is for when it does not.
// - Only `install` keeps a page, and only together with all its files. So what
//   opens without a connection is always one whole build.
// - Nothing of the person's is kept here: only files that are the same for all.

const CACHE = 'app-files'
/** The name the page is kept under. */
const PAGE = '/index.html'
/** The files the app needs without a connection, by path. */
const FILES = __PRECACHE__
/** How long the server may take for a page before the kept one is shown. */
const PAGE_WITHIN_MS = 4000

const isPage = (response) => response.headers.get('content-type')?.startsWith('text/html')

/** `path` from the server; anything but the file itself fails the install. */
async function download(path, init) {
  const response = await fetch(path, init)
  if (response.status !== 200 || response.redirected) {
    throw new Error(`${path}: answered ${response.status}`)
  }
  // a server without the file may answer with the app's page
  if (path !== '/' && isPage(response)) throw new Error(`${path}: answered with a page`)
  return response
}

async function install() {
  const cache = await caches.open(CACHE)
  await Promise.all(
    FILES.map(async (path) => {
      // the name holds a hash of the content: the same name is the same file
      if (!(await cache.match(path))) await cache.put(path, await download(path))
    }),
  )
  const page = await download('/', { cache: 'reload' }) // some servers redirect /index.html to it
  const html = await page.clone().text()
  for (const [, path] of html.matchAll(/["'](\/assets\/[^"']+)["']/g)) {
    // the server went on to another build meanwhile: its own worker comes next
    if (!FILES.includes(path)) throw new Error(`${path}: the page is of another build`)
  }
  await cache.put(PAGE, page)
  await self.skipWaiting()
}

async function activate() {
  const cache = await caches.open(CACHE)
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/assets/') && !FILES.includes(pathname)) await cache.delete(request)
  }
  await self.clients.claim()
}

async function openPage(request) {
  const answer = fetch(request)
  let timer
  const tooLate = new Promise((resolve) => {
    timer = setTimeout(resolve, PAGE_WITHIN_MS)
  })
  const first = await Promise.race([answer.catch(() => undefined), tooLate])
  clearTimeout(timer)
  if (first && first.status < 500) return first
  const cache = await caches.open(CACHE)
  return (await cache.match(PAGE)) ?? answer
}

async function openFile(request) {
  const cache = await caches.open(CACHE)
  return (await cache.match(request, { ignoreVary: true })) ?? fetch(request)
}

/** A font keeps its name when it changes, so the server's comes first. */
async function openFont(event) {
  const cache = await caches.open(CACHE)
  const answer = fetch(event.request)
  const response = await answer.catch(() => undefined)
  if (!response || response.status >= 500) {
    return (await cache.match(event.request, { ignoreVary: true })) ?? answer
  }
  if (response.status === 200 && !isPage(response)) {
    event.waitUntil(cache.put(event.request, response.clone()))
  }
  return response
}

self.addEventListener('install', (event) => event.waitUntil(install()))
self.addEventListener('activate', (event) => event.waitUntil(activate()))
self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    // the page behind a share link is not the app, and needs the server
    if (url.pathname === '/share' || url.pathname === '/share.html') return
    event.respondWith(openPage(request))
  } else if (url.pathname.startsWith('/assets/')) {
    // a sound is asked for in parts, which a whole kept file does not answer
    if (!request.headers.has('range')) event.respondWith(openFile(request))
  } else if (url.pathname.startsWith('/fonts/')) {
    event.respondWith(openFont(event))
  }
})
