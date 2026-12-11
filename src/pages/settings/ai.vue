<script setup lang="ts">
import SettingsSubsections from '@/components/settings/SettingsSubsections.vue'

// Settings → AI: the two ways AI works with the data. MCP lets an assistant
// outside the app (Claude, your own bot) in; the AI chat runs inside it.
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.ai') }}</h2>
    <p class="muted intro">{{ $t('settings.aiOverview') }}</p>
    <SettingsSubsections parent="ai" />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
</style>
