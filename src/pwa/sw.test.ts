// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import source from './sw.js?raw'

const ORIGIN = 'https://app.test'
const LISTED = ['/assets/main-B.js', '/assets/main-B.css']
const PAGE_B = '<script type="module" src="/assets/main-B.js"></script>'

/** The path of a request, as the cache and the made-up server look it up. */
const pathOf = (request: string | { url: string }) => {
  const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN)
  return url.pathname + url.search
}

/** Refuses what a real cache refuses: a body already read, any status but 200. */
function makeCache() {
  const entries = new Map<string, { body: string; type: string }>()
  return {
    entries,
    async match(request: string | { url: string }) {
      const found = entries.get(pathOf(request))
      return found && new Response(found.body, { headers: { 'content-type': found.type } })
    },
    async put(request: string | { url: string }, response: Response) {
      if (response.bodyUsed) throw new TypeError('the body was already read')
      if (response.status !== 200) throw new TypeError(`cannot keep a ${response.status}`)
      const type = response.headers.get('content-type') ?? ''
      entries.set(pathOf(request), { body: await response.text(), type })
    },
    async keys() {
      return [...entries.keys()].map((path) => ({ url: ORIGIN + path }))
    },
    async delete(request: { url: string }) {
      return entries.delete(pathOf(request))
    },
  }
}

const answer = (body: string, type = 'text/javascript', status = 200) =>
  new Response(body, { status, headers: { 'content-type': type } })
const page = (body: string, status = 200) => answer(body, 'text/html; charset=utf-8', status)

function setup() {
  const cache = makeCache()
  const server = vi.fn<
    (request: string | { url: string }, init?: RequestInit) => Promise<Response>
  >(async (request) => {
    const path = pathOf(request)
    if (path === '/') return page(PAGE_B)
    return LISTED.includes(path) ? answer(path) : answer('', 'text/plain', 404)
  })
  const listeners = new Map<string, (event: unknown) => void>()
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  }
  const caches = { open: async () => cache }
  new Function('self', 'caches', 'fetch', source.replace('__PRECACHE__', JSON.stringify(LISTED)))(
    self,
    caches,
    server,
  )

  /** Fires `install` or `activate`, and waits for what it waits for. */
  async function fire(type: string): Promise<void> {
    const waits: Promise<unknown>[] = []
    listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
  }

  /** The worker's answer to a request, or `undefined` when it leaves it alone. */
  function ask(
    path: string,
    { mode = 'cors', method = 'GET', headers = {} as Record<string, string> } = {},
  ): Promise<Response> | undefined {
    let given: Promise<Response> | undefined
    listeners.get('fetch')!({
      request: { url: new URL(path, ORIGIN).href, mode, method, headers: new Headers(headers) },
      respondWith: (p: Promise<Response>) => (given = Promise.resolve(p)),
      waitUntil: () => undefined,
    })
    return given
  }
  const open = (path: string) => ask(path, { mode: 'navigate' })

  return { cache, server, self, fire, ask, open }
}

const keep = (cache: ReturnType<typeof makeCache>, path: string, body = 'kept') =>
  cache.entries.set(path, { body, type: path.endsWith('.html') ? 'text/html' : 'text/plain' })
const offline = async () => {
  throw new TypeError('Failed to fetch')
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('installing', () => {
  it('keeps every listed file and the page, and fetches nothing it has already', async () => {
    const { cache, server, fire, self } = setup()
    keep(cache, '/assets/main-B.css')
    await fire('install')

    expect([...cache.entries.keys()].sort()).toEqual([
      '/assets/main-B.css',
      '/assets/main-B.js',
      '/index.html',
    ])
    expect(server.mock.calls.map(([request]) => pathOf(request))).toEqual([
      '/assets/main-B.js',
      '/',
    ])
    // not /index.html: some servers redirect that to /
    expect(server).toHaveBeenLastCalledWith('/', { cache: 'reload' })
    expect(self.skipWaiting).toHaveBeenCalled()
  })

  it('fails when a listed file is missing, and leaves the page from before', async () => {
    const { cache, server, fire, self } = setup()
    keep(cache, '/index.html', 'page A')
    server.mockImplementation(async (request) =>
      pathOf(request) === '/' ? page(PAGE_B) : answer('', 'text/plain', 404),
    )

    await expect(fire('install')).rejects.toThrow('404')
    expect(cache.entries.get('/index.html')?.body).toBe('page A')
    expect(self.skipWaiting).not.toHaveBeenCalled()
  })

  it('fails when a server without the file answers with the page instead', async () => {
    const { cache, server, fire } = setup()
    server.mockImplementation(async () => page(PAGE_B))

    await expect(fire('install')).rejects.toThrow('/assets/main-B')
    expect(cache.entries.size).toBe(0)
  })

  it('fails when the page is redirected: a browser refuses to open such a one', async () => {
    const { server, fire } = setup()
    const files = server.getMockImplementation()!
    server.mockImplementation(async (request) =>
      pathOf(request) === '/'
        ? Object.defineProperty(page(PAGE_B), 'redirected', { value: true })
        : files(request),
    )
    await expect(fire('install')).rejects.toThrow('/')
  })

  it('fails when the page is of another build than the files', async () => {
    const { cache, server, fire } = setup()
    keep(cache, '/index.html', 'page A')
    const files = server.getMockImplementation()!
    server.mockImplementation(async (request) =>
      pathOf(request) === '/' ? page(PAGE_B.replace('B', 'C')) : files(request),
    )

    await expect(fire('install')).rejects.toThrow('/assets/main-C.js')
    expect(cache.entries.get('/index.html')?.body).toBe('page A')
  })
})

describe('taking over', () => {
  it('drops the files of earlier builds only', async () => {
    const { cache, fire, self } = setup()
    for (const path of ['/assets/old.js', '/assets/main-B.js', '/index.html', '/fonts/x.woff2']) {
      keep(cache, path)
    }
    await fire('activate')

    expect([...cache.entries.keys()]).toEqual([
      '/assets/main-B.js',
      '/index.html',
      '/fonts/x.woff2',
    ])
    expect(self.clients.claim).toHaveBeenCalled()
  })
})

describe('opening a page', () => {
  it('shows what the server has, and leaves the kept page as it is', async () => {
    const { cache, server, open } = setup()
    keep(cache, '/index.html', 'page A')
    server.mockResolvedValue(page(PAGE_B))

    expect(await (await open('/settings'))!.text()).toBe(PAGE_B)
    expect(cache.entries.get('/index.html')?.body).toBe('page A')
  })

  it('shows the kept page without a connection', async () => {
    const { cache, server, open } = setup()
    keep(cache, '/index.html', 'page A')
    server.mockImplementation(offline)
    expect(await (await open('/settings'))!.text()).toBe('page A')
  })

  it('shows the kept page while the server is failing', async () => {
    const { cache, server, open } = setup()
    keep(cache, '/index.html', 'page A')
    server.mockResolvedValue(page('Bad gateway', 502))
    expect(await (await open('/'))!.text()).toBe('page A')
  })

  it('shows the kept page after 4 seconds without an answer, not before', async () => {
    const { cache, server, open } = setup()
    keep(cache, '/index.html', 'page A')
    server.mockReturnValue(new Promise(() => undefined))
    let shown: Response | undefined
    void open('/')!.then((response) => (shown = response))

    await vi.advanceTimersByTimeAsync(3999)
    expect(shown).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(await shown!.text()).toBe('page A')
  })

  it('waits for a slow answer when there is no kept page', async () => {
    const { server, open } = setup()
    server.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(page('slow')), 9000)),
    )
    const shown = open('/')!
    await vi.advanceTimersByTimeAsync(9000)
    expect(await (await shown).text()).toBe('slow')
  })

  it('never keeps the address the sign-in page returns to', async () => {
    const { cache, server, open } = setup()
    server.mockResolvedValue(page(PAGE_B))
    await open('/auth/callback?code=abc&state=x')
    expect(cache.entries.size).toBe(0)
  })

  it('leaves the share page alone: it is not the app', () => {
    const { open } = setup()
    expect(open('/share')).toBeUndefined()
    expect(open('/share.html')).toBeUndefined()
  })
})

describe('the files of the app', () => {
  it('come from the cache, without asking the server', async () => {
    const { cache, server, ask } = setup()
    keep(cache, '/assets/main-B.js')
    expect(await (await ask('/assets/main-B.js'))!.text()).toBe('kept')
    expect(server).not.toHaveBeenCalled()
  })

  // src/platform/webUpdate.ts learns from it that a newer build is out
  it('are missing when the server says so', async () => {
    const { cache, ask } = setup()
    expect((await ask('/assets/gone.js'))!.status).toBe(404)
    expect(cache.entries.size).toBe(0)
  })

  it('are left alone when only a part is asked for, as for a sound', () => {
    const { ask } = setup()
    expect(ask('/assets/pop.webm', { headers: { range: 'bytes=0-' } })).toBeUndefined()
  })
})

describe('the fonts to choose from', () => {
  it('come from the server, and without it from the cache', async () => {
    const { cache, server, ask } = setup()
    server.mockResolvedValueOnce(answer('font 2', 'font/woff2'))
    keep(cache, '/fonts/x.woff2', 'font 1')

    expect(await (await ask('/fonts/x.woff2'))!.text()).toBe('font 2')
    await vi.advanceTimersByTimeAsync(0)
    server.mockImplementation(offline)
    expect(await (await ask('/fonts/x.woff2'))!.text()).toBe('font 2')
  })

  it('come from the cache while the server is failing', async () => {
    const { cache, server, ask } = setup()
    keep(cache, '/fonts/x.woff2', 'font 1')
    server.mockResolvedValue(page('Bad gateway', 502))
    expect(await (await ask('/fonts/x.woff2'))!.text()).toBe('font 1')
  })

  it('are not kept when the server answers with a page', async () => {
    const { cache, server, ask } = setup()
    server.mockResolvedValue(page(PAGE_B))
    await ask('/fonts/x.woff2')
    await vi.advanceTimersByTimeAsync(0)
    expect(cache.entries.size).toBe(0)
  })
})

it('leaves everything else alone', () => {
  const { ask, open } = setup()
  expect(ask('/version.json')).toBeUndefined()
  expect(ask('https://api.test/assets/x.js')).toBeUndefined()
  expect(open('https://login.test/')).toBeUndefined()
  expect(ask('/assets/x.js', { method: 'POST' })).toBeUndefined()
  expect(ask('/', { mode: 'navigate', method: 'POST' })).toBeUndefined()
})
