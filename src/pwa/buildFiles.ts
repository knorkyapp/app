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
