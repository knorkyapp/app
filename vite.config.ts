import { defineConfig } from 'vite'
import VueRouter from 'unplugin-vue-router/vite'
import vue from '@vitejs/plugin-vue'
import VueDevTools from 'vite-plugin-vue-devtools'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'

// Read, not imported: the Vite config is its own TypeScript project, and
// src/config/app.ts imports this same file for the app itself.
const APP_NAME: string = JSON.parse(
  readFileSync(new URL('./src/config/app-identity.json', import.meta.url), 'utf8'),
).name

// The version the release script keeps in package.json, the same as the
// desktop's (src-tauri/tauri.conf.json): what the app shows as its own.
const APP_VERSION: string = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version

// One id per build. The app knows its own, and `version.json` beside it tells
// an open tab which build the server has now (src/platform/webUpdate.ts).
const BUILD_ID = Date.now().toString(36)

export default defineConfig({
  plugins: [
    // VueRouter must be registered BEFORE the vue plugin.
    VueRouter({ routesFolder: 'src/pages', dts: './typed-router.d.ts' }),
    vue(),
    // Dev server only (the plugin is `apply: 'serve'`), so `vite build` never sees it.
    // Hold Ctrl+Shift and hover to name the component under the cursor; click opens
    // that SFC in the editor. Shift+Alt+D toggles the full panel (tree, Pinia, router).
    VueDevTools(),
    // index.html's <title> is the app's name, from the one place it lives.
    {
      name: 'app-name',
      transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', APP_NAME),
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
    // Sounds stay files of their own: inlined, every one would be in the
    // bundle each user downloads, whether they ever turn a sound on or not.
    assetsInlineLimit: (file) => (file.endsWith('.webm') ? false : undefined),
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
