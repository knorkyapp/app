// The settings search query, shared by the search input, the tree and every
// SettingRow. Module scope on purpose: one query, no prop drilling, and no
// persistence — so this is a composable rather than a Pinia store.

import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { searchSettings, type SettingsSearchResult } from '@/settings/search'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'
import { telemetry } from '@/telemetry/telemetry'

const query = ref('')

/** Clear the shared query (used on unmount and between tests). */
export function resetSettingsSearch(): void {
  query.value = ''
}

export function useSettingsSearch(): {
  query: Ref<string>
  results: ComputedRef<SettingsSearchResult>
  active: ComputedRef<boolean>
} {
  const { t } = useI18n()
  const active = computed(() => query.value.trim().length > 0)
  // depends on t(), so results re-compute when the user switches language
  const results = computed(() =>
    searchSettings(query.value, (key) => t(key), {
      desktop: isTauri(),
      dev: import.meta.env.DEV,
      telemetry: telemetry.offered,
      dashboard: useAiChatAvailability().pro.value,
    }),
  )
  return { query, results, active }
}
