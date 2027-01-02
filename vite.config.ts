import { defineConfig } from 'vite'
import VueRouter from 'unplugin-vue-router/vite'
import vue from '@vitejs/plugin-vue'
import VueDevTools from 'vite-plugin-vue-devtools'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Plugin } from 'vite'
import { precacheList, PWA_ICONS, serviceWorkerSource, themeManifests } from './src/pwa/buildFiles'

// Read, not imported: the Vite config is its own TypeScript project, and
// src/config/app.ts imports this same file for the app itself.
const APP_NAME: string = JSON.parse(
  readFileSync(new URL('./src/config/app-identity.json', import.meta.url), 'utf8'),
).name

// Inlined into index.html (see the plugin below): a script of its own file
// would cost a blocking request before the first paint.
const BOOT_THEME = readFileSync(new URL('./src/styles/boot-theme.js', import.meta.url), 'utf8')

// The version the release script keeps in package.json, the same as the
// desktop's (src-tauri/tauri.conf.json): what the app shows as its own.
const APP_VERSION: string = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version

// One id per build. The app knows its own, and `version.json` beside it tells
// an open tab which build the server has now (src/platform/webUpdate.ts).
const BUILD_ID = Date.now().toString(36)

// Fonts the app does not build in (src/styles/fontLoader.ts): file name ->
// its path in node_modules. Named the same in every build, so the desktop can
// download them by name from the hosted web app.
const DOWNLOADABLE_FONTS: Record<
  string,
  { package: string; weights: number[]; subsets: Record<string, string> }
> = JSON.parse(
  readFileSync(new URL('./src/styles/downloadable-fonts.json', import.meta.url), 'utf8'),
)
const require = createRequire(import.meta.url)
const fontFiles = new Map(
  Object.entries(DOWNLOADABLE_FONTS).flatMap(([id, font]) => {
    const dir = new URL('.', `file://${require.resolve(`${font.package}/package.json`)}`)
    return font.weights.flatMap((w) =>
      Object.keys(font.subsets).map((subset) => {
        const file = `${id}-${subset}-${w}-normal.woff2`
        return [file, fileURLToPath(new URL(`files/${file}`, dir))] as const
      }),
    )
  }),
)

// Iosevka, the built-in font, also under a name that never changes: the
// sign-in pages (Logto's custom CSS, docs/logto-setup.md) load it from here,
// not from a CDN. The app itself keeps using its hashed copy.
const iosevkaDir = new URL('.', `file://${require.resolve('@fontsource/iosevka/package.json')}`)
for (const weight of [400, 500, 600, 700]) {
  const file = `iosevka-latin-${weight}-normal.woff2`
  fontFiles.set(file, fileURLToPath(new URL(`files/${file}`, iosevkaDir)))
}

// The Tauri CLI sets this while it builds the desktop app's frontend.
const isDesktopBuild = !!process.env.TAURI_ENV_PLATFORM

/**
 * The web app serves the downloadable fonts at `/fonts/<file>`; the desktop
 * build leaves them out. It also leaves out the web app's own SQLite (the
 * `.wasm` files): the desktop has its database in Rust and never loads them,
 * and every file in the build is inside the installer.
 */
function downloadableFonts(): Plugin {
  return {
    name: 'downloadable-fonts',
    configureServer(server) {
      server.middlewares.use('/fonts', (req, res, next) => {
        const path = fontFiles.get((req.url ?? '').replace(/^\//, ''))
        if (!path) return next()
        res.setHeader('Content-Type', 'font/woff2')
        res.end(readFileSync(path))
      })
    },
    generateBundle(_options, bundle) {
      if (isDesktopBuild) {
        for (const name of Object.keys(bundle)) if (name.endsWith('.wasm')) delete bundle[name]
        return
      }
      for (const [file, path] of fontFiles) {
        this.emitFile({ type: 'asset', fileName: `fonts/${file}`, source: readFileSync(path) })
      }
    },
  }
}

/**
 * What makes the web app installable, and lets it open without a connection:
 * its manifest, icons and service worker. Web build only; the dev server
 * serves none of it.
 */
function pwa(): Plugin {
  return {
    name: 'pwa',
    apply: 'build',
    transformIndexHtml(html, { path }) {
      // not the share page: a client's guest installs nothing
      if (path !== '/index.html') return html
      const attrs = { rel: 'manifest', href: '/manifest.json' }
      // first, so that boot-theme.js can point it at the theme's own
      return [{ tag: 'link', attrs, injectTo: 'head-prepend' }]
    },
    generateBundle: {
      order: 'post', // the service worker lists every other file
      handler(_options, bundle) {
        const sw = readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8')
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: serviceWorkerSource(sw, precacheList(Object.keys(bundle))),
        })
        const tokens = readFileSync(new URL('./src/styles/tokens.css', import.meta.url), 'utf8')
        for (const [fileName, manifest] of Object.entries(themeManifests(APP_NAME, tokens))) {
          this.emitFile({ type: 'asset', fileName, source: JSON.stringify(manifest) })
        }
        for (const icon of PWA_ICONS) {
          const source = readFileSync(new URL(`./src/assets/pwa/${icon}`, import.meta.url))
          this.emitFile({ type: 'asset', fileName: `icons/${icon}`, source })
        }
      },
    },
  }
}

export default defineConfig({
  plugins: [
    // VueRouter must be registered BEFORE the vue plugin.
    VueRouter({ routesFolder: 'src/pages', dts: './typed-router.d.ts' }),
    vue(),
    // Dev server only (the plugin is `apply: 'serve'`), so `vite build` never sees it.
    // Hold Ctrl+Shift and hover to name the component under the cursor; click opens
    // that SFC in the editor. Shift+Alt+D toggles the full panel (tree, Pinia, router).
    VueDevTools(),
    // index.html's <title> is the app's name, from the one place it lives, and
    // its <head> puts the person's theme on before the page is drawn.
    {
      name: 'app-name',
      transformIndexHtml: (html) =>
        html.replaceAll('%APP_NAME%', APP_NAME).replace('%BOOT_THEME%', () => BOOT_THEME),
    },
    downloadableFonts(),
    isDesktopBuild ? undefined : pwa(),
    // A client's page has its address without `.html`, as Caddy serves it.
    {
      name: 'share-page',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === '/share') req.url = '/share.html'
          next()
        })
      },
    },
    {
      name: 'build-id',
      config: () => ({
        define: {
          __BUILD_ID__: JSON.stringify(BUILD_ID),
          __APP_VERSION__: JSON.stringify(APP_VERSION),
        },
      }),
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ id: BUILD_ID }),
        })
      },
    },
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // PowerSync's browser SDK ships its own web workers and SQLite WASM; Vite's
  // dependency pre-bundling would break the paths they load each other by.
  optimizeDeps: { exclude: ['@powersync/web'] },
  worker: { format: 'es' },
  build: {
    // Source maps only for a release build that sends them to PostHog
    // (scripts/release/build-release.mjs), which deletes them afterwards.
    // `hidden`: no file names the map it came from.
    sourcemap: process.env.SOURCE_MAPS === 'hidden' ? 'hidden' : false,
    // Sounds stay files of their own: inlined, every one would be in the
    // bundle each user downloads, whether they ever turn a sound on or not.
    assetsInlineLimit: (file) => (file.endsWith('.webm') ? false : undefined),
    // The page a client opens from a share link lives on the web app's address only.
    rollupOptions: isDesktopBuild
      ? undefined
      : {
          input: {
            main: fileURLToPath(new URL('./index.html', import.meta.url)),
            share: fileURLToPath(new URL('./share.html', import.meta.url)),
          },
        },
  },
  server: {
    port: 1420,
    strictPort: true,
    // Cargo writes and locks files under src-tauri/target while it builds; on
    // Windows watching them fails with EBUSY and takes the dev server down.
    watch: { ignored: ['**/src-tauri/**'] },
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
})
