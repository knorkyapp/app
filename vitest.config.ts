import { configDefaults, defineConfig } from 'vitest/config'
import VueRouter from 'unplugin-vue-router/vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [VueRouter({ routesFolder: 'src/pages', dts: './typed-router.d.ts' }), vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // `pnpm test:changed` walks the imports without the `?raw` query, and would
  // read schema.sql as code.
  assetsInclude: ['**/*.sql'],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    // Git-ignored folders hold other checkouts with test runners of their own.
    // The Claude Code plugin's tests run with `claude plugin test`.
    exclude: [...configDefaults.exclude, 'private/**'],
  },
})
