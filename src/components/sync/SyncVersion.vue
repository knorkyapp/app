<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { APP_VERSION } from '@/config/version'
import BaseButton from '@/components/ui/BaseButton.vue'

// The app's version at the foot of the sync details. Clicked seven times in
// a row, it unlocks expert mode and turns it on, as a phone's build number
// does for its developer options.
const settings = useSettingsStore()

/** Clicks it takes to unlock expert mode. */
const CLICKS = 7
/** A pause longer than this starts the count again. */
const PAUSE_MS = 3_000
/** From this many clicks left on, the count shows. */
const SHOW_FROM = 4

const clicks = ref(0)
let lastAt = 0

const unlocked = computed(() => settings.syncExpertUnlocked || settings.syncExpertMode)
const left = computed(() => CLICKS - clicks.value)

function click() {
  if (unlocked.value) {
    clicks.value = CLICKS
    return
  }
  const now = Date.now()
  clicks.value = now - lastAt > PAUSE_MS ? 1 : clicks.value + 1
  lastAt = now
  if (clicks.value >= CLICKS) {
    settings.syncExpertUnlocked = true
    settings.syncExpertMode = true
  }
}
</script>

<template>
  <footer class="version">
    <BaseButton variant="plain" class="tap" data-test="sync-version" @click="click">
      {{ $t('syncPanel.version', { version: APP_VERSION }) }}
    </BaseButton>
    <p
      v-if="clicks > 0 && (unlocked || left <= SHOW_FROM)"
      class="note"
      aria-live="polite"
      data-test="sync-version-note"
    >
      <template v-if="unlocked">{{ $t('syncPanel.unlocked') }}</template>
      <template v-else-if="left <= SHOW_FROM">
        {{ $t('syncPanel.stepsLeft', { count: left }, left) }}
      </template>
    </p>
  </footer>
</template>

<style scoped>
.version {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.tap {
  padding: var(--space-1) var(--space-2);
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  user-select: none;
}
.tap:hover {
  filter: none;
  color: var(--text);
}
.note {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.78rem;
}
</style>
