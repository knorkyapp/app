// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { BASE_MODES, NAMED_THEMES } from '@/styles/themes'
import {
  precacheList,
  PWA_ICONS,
  serviceWorkerSource,
  themeManifests,
  webManifest,
} from './buildFiles'

// Through `process.getBuiltinModule`: src/ is typed for the browser, without Node.
const { readFileSync } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:fs'): { readFileSync(path: URL): Uint8Array } }
  }
).process.getBuiltinModule('node:fs')

const read = (path: string) => readFileSync(new URL(path, import.meta.url))
const tokens = new TextDecoder().decode(read('../styles/tokens.css'))

describe('the web app manifest', () => {
  it('describes an app of its own, opened at the start page', () => {
    expect(webManifest('Name', '#ffffff')).toMatchObject({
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

  it('comes once per theme, each in the colour of that theme at the screen edge', () => {
    const files = themeManifests('Name', tokens)
    const themes = [...BASE_MODES.filter((mode) => mode !== 'system'), ...NAMED_THEMES]
    expect(Object.keys(files).sort()).toEqual(
      ['manifest.json', ...themes.map((theme) => `manifest-${theme}.json`)].sort(),
    )
    const colors = (file: string) => [files[file].theme_color, files[file].background_color]
    expect(colors('manifest.json')).toEqual(['#ffffff', '#ffffff'])
    expect(colors('manifest-light.json')).toEqual(['#ffffff', '#ffffff'])
    expect(colors('manifest-dark.json')).toEqual(['#1e2228', '#1e2228'])
    expect(colors('manifest-dracula.json')).toEqual(['#343746', '#343746'])
  })

  it('is the same app in every theme, or an installed one would not take the new colour', () => {
    const ids = Object.values(themeManifests('Name', tokens)).map((manifest) => manifest.id)
    expect(new Set(ids)).toEqual(new Set(['/']))
  })

  it('is not built for a theme without a colour', () => {
    expect(() => themeManifests('Name', ':root { --bg: #fff; }')).toThrow('--surface')
  })

  it('states the size each icon really has', () => {
    const sizes = PWA_ICONS.map((name) => {
      // a copy: Node may hand out a small file as a part of a larger buffer
      const png = new DataView(Uint8Array.from(read(`../assets/pwa/${name}`)).buffer)
      return `${png.getUint32(16)}x${png.getUint32(20)}`
    })
    expect(sizes).toEqual(webManifest('Name', '#ffffff').icons.map((icon) => icon.sizes))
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
