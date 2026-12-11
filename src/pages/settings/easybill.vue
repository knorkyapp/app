<script setup lang="ts">
import { featureEnabled } from '@/config/features'
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import InvoicingIntegration from '@/components/settings/integrations/InvoicingIntegration.vue'

// Desktop only, like Lexware: the key is kept in the keychain. Offered only
// while the invoicing tools are switched on (src/config/features.ts).
const onServer = tokensOnlyInAccount()
const offered = featureEnabled('invoiceTools')
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('integrations.easybill') }}</h2>
    <p v-if="onServer" class="muted" data-test="integration-desktop-only">
      {{ $t('integrations.desktopOnly') }}
    </p>
    <InvoicingIntegration v-else-if="offered" provider="easybill" />
  </section>
</template>
