<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { Receipt } from '@lucide/vue'
import type { ConfigurationState } from '@/integrations/issues/types'
import { getSecret } from '@/integrations/secrets'
import { integrationsRevision } from '@/integrations/revision'
import { providerFor } from '@/integrations/invoicing/registry'
import type { ProviderId } from '@/integrations/invoicing/types'
import ProviderCard from './ProviderCard.vue'
import ProviderToken from './ProviderToken.vue'

// The invoicing tools beside Lexware Office (which has its own card on the
// page): a token each, kept in the keychain, so desktop only like Lexware.
const IDS = ['sevdesk', 'easybill'] as const satisfies readonly ProviderId[]
const tools = IDS.map((id) => providerFor(id))

const states = ref<Record<(typeof IDS)[number], ConfigurationState>>({
  sevdesk: 'noToken',
  easybill: 'noToken',
})

async function refresh(): Promise<void> {
  const next = { ...states.value }
  for (const tool of tools) {
    const token = await getSecret(tool.account).catch(() => null)
    next[tool.id as (typeof IDS)[number]] = token ? 'ready' : 'noToken'
  }
  states.value = next
}

onMounted(refresh)
// a token saved on this page shows as connected without a reload
watch(integrationsRevision, () => void refresh())
</script>

<template>
  <ProviderCard
    v-for="tool in tools"
    :key="tool.id"
    :source="tool.id"
    :name="tool.name"
    :logo="Receipt"
    :state="states[tool.id as (typeof IDS)[number]]"
  >
    <ProviderToken
      :account="tool.account"
      :desc-key="`integrations.${tool.id}TokenDesc`"
      :token-url="tool.tokenUrl"
      :verify="(token: string) => tool.verifyToken(token)"
    />
  </ProviderCard>
</template>
