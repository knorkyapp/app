<script setup lang="ts">
import { APP_NAME } from '@/config/app'
import { homepage } from '@/config/hosted'
import AppWordmark from '@/components/AppWordmark.vue'

// The top of the share page: the wordmark, linking to the website. A build for
// another server has no website of ours to point at, so its wordmark is plain.
const home = homepage()
</script>

<template>
  <header class="brand">
    <a
      v-if="home"
      :href="home"
      target="_blank"
      rel="noopener"
      class="home"
      data-test="share-home"
      :aria-label="$t('share.homepage', { app: APP_NAME })"
    >
      <AppWordmark class="mark" />
    </a>
    <AppWordmark v-else class="mark" data-test="share-wordmark" />
  </header>
</template>

<style scoped>
.brand {
  display: flex;
}
.home {
  display: inline-flex;
  border-radius: var(--radius-sm);
}
.home:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 4px;
}
.mark {
  height: 26px;
}
</style>
