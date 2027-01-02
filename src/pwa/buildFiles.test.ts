// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { PWA_ICONS, webManifest } from './buildFiles'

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
      const png = new DataView(read(`../assets/pwa/${name}`).slice().buffer)
      return `${png.getUint32(16)}x${png.getUint32(20)}`
    })
    expect(sizes).toEqual(webManifest('Name').icons.map((icon) => icon.sizes))
  })
})
