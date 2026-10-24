import { watch } from 'vue'
import { useRouter } from 'vue-router'
import { useSettingsStore } from '@/stores/settings'
import { telemetry } from '@/telemetry/telemetry'

/**
 * Hands the two switches in Settings → General to telemetry, once they are
 * read and on every change, and names each page opened. Installed once, in
 * App.vue.
 */
export function useTelemetry(): void {
  const settings = useSettingsStore()
  watch(
    () => [settings.isLoaded, settings.shareUsageStats, settings.sendErrorReports] as const,
    ([loaded, usage, errors]) => {
      if (loaded) telemetry.setConsent({ usage, errors })
    },
    { immediate: true },
  )

  // The route's name ("/clients/[id]"), never its address, which holds ids.
  const router = useRouter()
  const pageName = (name: unknown) => String(name ?? 'unknown')
  router.afterEach((to, _from, failure) => {
    if (!failure) telemetry.pageview(pageName(to.name))
  })
  if (router.currentRoute.value.matched.length > 0) {
    telemetry.pageview(pageName(router.currentRoute.value.name))
  }
}
