<script setup lang="ts">
import { Receipt } from '@lucide/vue'
import { getSecret } from '@/integrations/secrets'
import { providerFor } from '@/integrations/invoicing/registry'
import { useIntegrationState } from '@/composables/useIntegrationState'
import ProviderCard from '@/components/settings/ProviderCard.vue'
import ProviderToken from '@/components/settings/ProviderToken.vue'

// An invoicing tool beside Lexware Office (sevDesk, easybill): a token, kept
// in the keychain, so desktop only like Lexware.
const props = defineProps<{ provider: 'sevdesk' | 'easybill' }>()
const tool = providerFor(props.provider)

const { state } = useIntegrationState(async () => {
  const token = await getSecret(tool.account).catch(() => null)
  return token ? 'ready' : 'noToken'
})
</script>

<template>
  <ProviderCard :source="tool.id" :name="tool.name" :logo="Receipt" :state="state">
    <ProviderToken
      :account="tool.account"
      :desc-key="`integrations.${tool.id}TokenDesc`"
      :token-url="tool.tokenUrl"
      :verify="(token: string) => tool.verifyToken(token)"
    />
  </ProviderCard>
</template>
