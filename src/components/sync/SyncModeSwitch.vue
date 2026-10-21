<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'

// Overview or expert mode, for the sync details' panel and page alike; the
// choice is remembered. Offered once seven clicks on the app version
// unlocked expert mode (SyncVersion.vue).
const settings = useSettingsStore()
</script>

<template>
  <div v-if="settings.syncExpertUnlocked || settings.syncExpertMode" class="modes" role="tablist">
    <button
      role="tab"
      :aria-selected="!settings.syncExpertMode"
      :class="{ on: !settings.syncExpertMode }"
      data-test="sync-panel-overview"
      @click="settings.syncExpertMode = false"
    >
      {{ $t('syncPanel.overview') }}
    </button>
    <button
      role="tab"
      :aria-selected="settings.syncExpertMode"
      :class="{ on: settings.syncExpertMode }"
      data-test="sync-panel-expert"
      @click="settings.syncExpertMode = true"
    >
      {{ $t('syncPanel.expert') }}
    </button>
  </div>
</template>

<style scoped>
.modes {
  display: inline-flex;
  flex: none;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg);
}
.modes button {
  padding: 4px 12px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.modes button.on {
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}
</style>
