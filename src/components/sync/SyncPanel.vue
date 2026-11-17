<script setup lang="ts">
import { useRouter } from 'vue-router'
import { SquareArrowOutUpRight, X } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { useBackCloses } from '@/composables/useBackCloses'
import AppSheet from '@/components/ui/AppSheet.vue'
import SyncOverview from './SyncOverview.vue'
import SyncExpert from './SyncExpert.vue'
import SyncModeSwitch from './SyncModeSwitch.vue'
import SyncVersion from './SyncVersion.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Everything about sync, opened from the sync button in the status bar: in
// plain words by default, every raw detail in expert mode. The mode is
// remembered. The same details have a page of their own, `/sync`.
const emit = defineEmits<{ close: [] }>()
const settings = useSettingsStore()
const router = useRouter()
// Back closes the panel rather than leaving the page under it
const { release } = useBackCloses(() => emit('close'))

// close the panel, then open the page — in the panel's history entry, so
// Back from the page returns to the page under the panel
function openPage() {
  release()
  emit('close')
  router.replace('/sync')
}
</script>

<template>
  <!-- named "Sync details", as the button that opens it says -->
  <AppSheet
    :hidden-title="$t('syncPanel.open')"
    width="560px"
    data-test="sync-panel"
    @close="emit('close')"
  >
    <header class="head">
      <h2>{{ $t('syncPanel.title') }}</h2>
      <SyncModeSwitch />
      <BaseButton
        variant="plain"
        class="icon"
        :title="$t('syncPanel.openPage')"
        :aria-label="$t('syncPanel.openPage')"
        data-test="sync-panel-open-page"
        @click="openPage"
      >
        <SquareArrowOutUpRight :size="16" />
      </BaseButton>
      <BaseButton
        variant="plain"
        class="icon"
        :title="$t('common.close')"
        :aria-label="$t('common.close')"
        data-test="sync-panel-close"
        @click="emit('close')"
      >
        <X :size="18" />
      </BaseButton>
    </header>
    <SyncExpert v-if="settings.syncExpertMode" />
    <!-- a link inside closes the panel; the router hands it the panel's history entry -->
    <SyncOverview v-else @leave="emit('close')" />
    <SyncVersion />
  </AppSheet>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
/* a phone has no room for the switch beside the title and the buttons */
@media (max-width: 640px) {
  .head .modes {
    order: 1;
  }
}
h2 {
  margin: 0;
  flex: 1 1 auto;
  font-size: 1.15rem;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
