<script setup lang="ts">
import { APP_NAME } from '@/config/app'
import logoUrl from '@/assets/logo/logo.svg'
import AppWordmark from '@/components/AppWordmark.vue'

// The top of the sidebar: the wordmark, or just the logo while the sidebar is
// collapsed to icons and has no room for the name.
defineProps<{ collapsed?: boolean }>()
</script>

<template>
  <img
    v-if="collapsed"
    class="brand logo"
    data-test="sidebar-logo"
    :src="logoUrl"
    :title="APP_NAME"
    :alt="APP_NAME"
  />
  <AppWordmark v-else class="brand" data-test="sidebar-wordmark" />
</template>

<style scoped>
.brand {
  height: 30px;
}
.logo {
  display: block;
  width: 30px;
  align-self: center;
}
</style>
