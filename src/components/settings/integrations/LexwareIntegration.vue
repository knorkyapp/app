<script setup lang="ts">
import {
  LEXWARE_ACCOUNT,
  LEXWARE_TOKEN_URL,
  lexwareConfiguration,
  verifyToken,
} from '@/integrations/lexware/client'
import { useIntegrationState } from '@/composables/useIntegrationState'
import LexwareLogo from '@/components/icons/LexwareLogo.vue'
import ProviderCard from '@/components/settings/ProviderCard.vue'
import ProviderToken from '@/components/settings/ProviderToken.vue'

// Lexware is not an issue provider; it shares the card and the token field,
// nothing else.
const { state } = useIntegrationState(lexwareConfiguration)
</script>

<template>
  <ProviderCard source="lexware" name="Lexware Office" :logo="LexwareLogo" :state="state">
    <ProviderToken
      :account="LEXWARE_ACCOUNT"
      desc-key="integrations.lexwareTokenDesc"
      :token-url="LEXWARE_TOKEN_URL"
      :verify="verifyToken"
    />
  </ProviderCard>
</template>
