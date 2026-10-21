/// <reference types="vite/client" />
/// <reference types="unplugin-vue-router/client" />

/** The build's id (vite.config.ts); not defined under test. */
declare const __BUILD_ID__: string | undefined
declare const __APP_VERSION__: string | undefined

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

// vue-cal v4 ships no types
declare module 'vue-cal' {
  import type { DefineComponent } from 'vue'
  const VueCal: DefineComponent<Record<string, unknown>>
  export default VueCal
}
declare module 'vue-cal/dist/i18n/*' {
  const locale: Record<string, unknown>
  export default locale
}
