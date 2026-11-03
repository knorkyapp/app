<script setup lang="ts">
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'
import { useSettingsStore } from '@/stores/settings'

// Overview or expert mode, for the sync details' panel and page alike; the
// choice is remembered. Offered once seven clicks on the app version
// unlocked expert mode (SyncVersion.vue).
const settings = useSettingsStore()

// Clicking the selected mode would clear the group; one is always chosen.
function pick(value: unknown) {
  if (value === 'overview' || value === 'expert') settings.syncExpertMode = value === 'expert'
}
</script>

<template>
  <ToggleGroupRoot
    v-if="settings.syncExpertUnlocked || settings.syncExpertMode"
    type="single"
    class="modes"
    :model-value="settings.syncExpertMode ? 'expert' : 'overview'"
    :aria-label="$t('syncPanel.mode')"
    @update:model-value="pick"
  >
    <ToggleGroupItem
      value="overview"
      :class="{ on: !settings.syncExpertMode }"
      data-test="sync-panel-overview"
    >
      {{ $t('syncPanel.overview') }}
    </ToggleGroupItem>
    <ToggleGroupItem
      value="expert"
      :class="{ on: settings.syncExpertMode }"
      data-test="sync-panel-expert"
    >
      {{ $t('syncPanel.expert') }}
    </ToggleGroupItem>
  </ToggleGroupRoot>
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
