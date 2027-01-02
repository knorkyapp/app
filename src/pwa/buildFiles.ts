/**
 * What the web build adds so that the app can be installed from a browser.
 * Used by vite.config.ts only. The desktop build gets none of it: it is an
 * installed app already, and Tauri brings no such thing of its own.
 */

/** In `src/assets/pwa/`, drawn from the logo by `pnpm icons`. */
export const PWA_ICONS = ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png'] as const

/** The light theme's `--bg` (src/styles/tokens.css). */
const BACKGROUND = '#f7f8fa'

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

/** The web app manifest, for an app called `name`. */
export function webManifest(name: string): WebManifest {
  return {
    id: '/',
    name,
    short_name: name,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: BACKGROUND,
    theme_color: BACKGROUND,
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
