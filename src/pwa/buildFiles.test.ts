// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { PWA_ICONS, webManifest } from './buildFiles'

const at = (path: string) => new URL(path, import.meta.url)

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
    const bg = /--bg: (#[0-9a-f]{6});/.exec(readFileSync(at('../styles/tokens.css'), 'utf8'))?.[1]
    expect(bg).toBe('#f7f8fa')
    expect(webManifest('Name')).toMatchObject({ background_color: bg, theme_color: bg })
  })

  it('states the size each icon really has', () => {
    const sizes = PWA_ICONS.map((name) => {
      const png = readFileSync(at(`../assets/pwa/${name}`))
      return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`
    })
    expect(sizes).toEqual(webManifest('Name').icons.map((icon) => icon.sizes))
  })
})
