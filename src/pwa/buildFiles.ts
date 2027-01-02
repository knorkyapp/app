/**
 * What the web build adds so that the app can be installed from a browser.
 * Used by vite.config.ts only. The desktop build gets none of it: it is an
 * installed app already, and Tauri brings no such thing of its own.
 */

import { NAMED_THEMES } from '../styles/themes'

/** In `src/assets/pwa/`, drawn from the logo by `pnpm icons`. */
export const PWA_ICONS = ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png'] as const

interface ManifestIcon {
  src: string
  sizes: string
  type: string
  purpose: string
}

export interface WebManifest {
  icons: ManifestIcon[]
  [member: string]: unknown
}

/**
 * The web app manifest, for an app called `name` whose edges are `color`.
 * Chrome on Android paints the bar with the phone's three buttons in
 * `theme_color`; before version 156 `background_color` showed through it.
 */
export function webManifest(name: string, color: string): WebManifest {
  return {
    id: '/',
    name,
    short_name: name,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: color,
    theme_color: color,
    icons: PWA_ICONS.map((file) => {
      const size = /(\d+)\.png$/.exec(file)?.[1]
      return {
        src: `/icons/${file}`,
        sizes: `${size}x${size}`,
        type: 'image/png',
        purpose: file.includes('maskable') ? 'maskable' : 'any',
      }
    }),
  }
}

/**
 * A manifest holds one colour, so there is one per theme, by file name; the
 * page links the one of the person's theme (src/styles/browserBars.ts). The
 * same `id` in all of them makes them one app, which takes the new colour when
 * the theme changes. `manifest.json` is the light one, for a page that has not
 * chosen yet. `tokens` is the text of src/styles/tokens.css.
 */
export function themeManifests(name: string, tokens: string): Record<string, WebManifest> {
  const surface = (selector: string) => {
    const block = tokens.slice(tokens.indexOf(`${selector} {`)).split('}')[0]
    const color = /--surface: (#[0-9a-f]{6});/.exec(block)?.[1]
    if (!color) throw new Error(`tokens.css has no --surface for ${selector}`)
    return color
  }
  const light = webManifest(name, surface(':root'))
  const others = ['dark', ...NAMED_THEMES].map((theme) => [
    `manifest-${theme}.json`,
    webManifest(name, surface(`[data-theme='${theme}']`)),
  ])
  return { 'manifest.json': light, 'manifest-light.json': light, ...Object.fromEntries(others) }
}

/**
 * The paths the service worker keeps, out of every file the build wrote: all
 * code, styles and the built-in font, and the one SQLite the browser database
 * runs on (`OPFSCoopSyncVFS` in src/sync/web/webDatabase.ts). Left out: the
 * three SQLites it does not use, and the sounds, which browsers ask for in
 * parts that a kept file does not answer.
 */
export function precacheList(fileNames: string[]): string[] {
  return fileNames
    .filter((name) => /^assets\/.+\.(js|css|woff2|wasm)$/.test(name))
    .filter((name) => !name.endsWith('.wasm') || /^assets\/wa-sqlite-(?!async-)/.test(name))
    .map((name) => `/${name}`)
    .sort()
}

const PLACEHOLDER = '__PRECACHE__'

/** `src/pwa/sw.js` with its list of files filled in. Throws rather than build one that fails. */
export function serviceWorkerSource(source: string, files: string[]): string {
  if (!source.includes(PLACEHOLDER)) throw new Error(`sw.js has no ${PLACEHOLDER}`)
  const wasm = files.filter((file) => file.endsWith('.wasm'))
  if (wasm.length !== 1) {
    throw new Error(`the service worker needs exactly one .wasm, not ${wasm.length}: ${wasm}`)
  }
  return source.replace(PLACEHOLDER, () => JSON.stringify(files))
}
