<script setup lang="ts">
import { APP_NAME } from '@/config/app'
import logoUrl from '@/assets/logo/logo.svg'
import AppWordmark from '@/components/AppWordmark.vue'

// The wordmark, or with `compact` (a phone's top bar) just the logo. Size it
// by height, on the element.
defineProps<{ compact?: boolean }>()
</script>

<template>
  <img
    v-if="compact"
    class="logo"
    data-test="brand-logo"
    :src="logoUrl"
    :title="APP_NAME"
    :alt="APP_NAME"
  />
  <AppWordmark v-else data-test="brand-wordmark" />
</template>

<style scoped>
.logo {
  display: block;
  width: auto;
}
</style>
