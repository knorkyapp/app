import { onMounted, ref, watch, type Ref } from 'vue'
import type { ConfigurationState } from '@/integrations/issues/types'
import { integrationsRevision } from '@/integrations/revision'

/**
 * Whether an integration is connected, as its card shows it: asked once on
 * mount, and again whenever a token or a repository list changes, so a token
 * saved on the same page shows as connected without a reload.
 */
export function useIntegrationState(check: () => Promise<ConfigurationState>): {
  state: Ref<ConfigurationState>
} {
  const state = ref<ConfigurationState>('noToken')
  const refresh = async () => {
    state.value = await check()
  }
  onMounted(refresh)
  watch(integrationsRevision, () => void refresh())
  return { state }
}
