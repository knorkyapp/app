// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { precacheList, PWA_ICONS, serviceWorkerSource, webManifest } from './buildFiles'

// Through `process.getBuiltinModule`: src/ is typed for the browser, without Node.
const { readFileSync } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:fs'): { readFileSync(path: URL): Uint8Array } }
  }
).process.getBuiltinModule('node:fs')

const read = (path: string) => readFileSync(new URL(path, import.meta.url))

describe('the web app manifest', () => {
  it('describes an app of its own, opened at the start page', () => {
    expect(webManifest('Name')).toMatchObject({
      id: '/',
      name: 'Name',
      short_name: 'Name',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        {
          src: '/icons/icon-maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    })
  })

  it('opens in the colour of the light theme', () => {
    const bg = /--bg: (#[0-9a-f]{6});/.exec(
      new TextDecoder().decode(read('../styles/tokens.css')),
    )?.[1]
    expect(bg).toBe('#f7f8fa')
    expect(webManifest('Name')).toMatchObject({ background_color: bg, theme_color: bg })
  })

  it('states the size each icon really has', () => {
    const sizes = PWA_ICONS.map((name) => {
      // a copy: Node may hand out a small file as a part of a larger buffer
      const png = new DataView(Uint8Array.from(read(`../assets/pwa/${name}`)).buffer)
      return `${png.getUint32(16)}x${png.getUint32(20)}`
    })
    expect(sizes).toEqual(webManifest('Name').icons.map((icon) => icon.sizes))
  })
})

describe('the files kept for use without a connection', () => {
  // a hash in a file name may hold `-` and `_`
  it('are those the app needs, and no other', () => {
    expect(
      precacheList([
        'assets/main-A.js',
        'assets/main-A.css',
        'assets/iosevka-latin-400-normal-A.woff2',
        'assets/pop-A.webm',
        'assets/wa-sqlite-D-q_tV18.wasm',
        'assets/wa-sqlite-async-D-q_tV18.wasm',
        'assets/mc-wa-sqlite-A.wasm',
        'assets/mc-wa-sqlite-async-A.wasm',
        'fonts/fira-code-latin-400-normal.woff2',
        'index.html',
        'version.json',
      ]),
    ).toEqual([
      '/assets/iosevka-latin-400-normal-A.woff2',
      '/assets/main-A.css',
      '/assets/main-A.js',
      '/assets/wa-sqlite-D-q_tV18.wasm',
    ])
  })

  it('are written into the service worker', () => {
    const source = serviceWorkerSource('const F = __PRECACHE__', [
      '/assets/a$&.js',
      '/assets/b.wasm',
    ])
    expect(source).toBe('const F = ["/assets/a$&.js","/assets/b.wasm"]')
  })

  it('stop the build when the worker has no place for them', () => {
    expect(() => serviceWorkerSource('const F = []', ['/assets/b.wasm'])).toThrow('__PRECACHE__')
  })

  it('stop the build without exactly one SQLite: the app would not open', () => {
    for (const files of [['/assets/a.js'], ['/assets/b.wasm', '/assets/c.wasm']]) {
      expect(() => serviceWorkerSource('__PRECACHE__', files)).toThrow('wasm')
    }
  })
})
