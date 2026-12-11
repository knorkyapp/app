<script setup lang="ts">
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import LexwareIntegration from '@/components/settings/integrations/LexwareIntegration.vue'

// Desktop only: Lexware is called straight from the app, and the browser has
// no keychain to keep its key in. The tree leaves it out on the web; an old
// link still lands here, and is told why.
const onServer = tokensOnlyInAccount()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('integrations.lexware') }}</h2>
    <p v-if="onServer" class="muted" data-test="integration-desktop-only">
      {{ $t('integrations.desktopOnly') }}
    </p>
    <LexwareIntegration v-else />
  </section>
</template>
