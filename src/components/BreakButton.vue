<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Coffee } from '@lucide/vue'
import { useBreaksStore } from '@/stores/breaks'
import { useSettingsStore } from '@/stores/settings'
import { useBreakToggle } from '@/composables/useBreakToggle'
import { useShortcut } from '@/composables/useShortcut'
import { useElapsed } from '@/composables/useElapsed'
import { useFormat } from '@/composables/useFormat'
import BaseButton from '@/components/ui/BaseButton.vue'

// A coffee cup in the title bar: starts a break, which stops this device's
// timers, and while one runs shows how long, and ends it, starting again
// what it stopped. Shown with breaks switched on, and while a break runs
// (one the assistant or another device started, or from before the switch
// went off), so it can always be ended here.
const { t } = useI18n()
const breaks = useBreaksStore()
const settings = useSettingsStore()
const fmt = useFormat()
const shortcut = useShortcut('break.toggle')

const running = computed(() => breaks.running !== null)
const shown = computed(() => settings.breaksEnabled || running.value)
const { elapsedMs } = useElapsed(() =>
  breaks.running ? Date.parse(breaks.running.startTime) : null,
)
const label = computed(() => t(running.value ? 'top.endBreak' : 'top.startBreak'))
// running, the button shows the break's time: its name starts with it
const name = computed(() =>
  running.value ? `${fmt.duration(elapsedMs.value)}, ${label.value}` : label.value,
)

const { busy, toggle } = useBreakToggle()
</script>

<template>
  <AppTooltip v-if="shown" :label="label" :shortcut="shortcut.text.value">
    <BaseButton
      variant="plain"
      class="break-btn"
      :class="{ running }"
      data-test="break-button"
      :aria-label="name"
      :aria-keyshortcuts="shortcut.aria.value"
      :aria-pressed="running ? 'true' : 'false'"
      :disabled="busy"
      @click="toggle"
    >
      <Coffee :size="20" aria-hidden="true" />
      <span v-if="running" class="elapsed" data-test="break-elapsed">
        {{ fmt.duration(elapsedMs) }}
      </span>
    </BaseButton>
  </AppTooltip>
</template>

<style scoped>
.break-btn {
  height: 38px;
  min-width: 38px;
  flex: 0 0 auto;
  padding: 0 var(--space-2);
  border: none;
  border-radius: 19px;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  cursor: pointer;
  font: inherit;
  font-variant-numeric: tabular-nums;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.break-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.break-btn:disabled {
  cursor: default;
}
/* on a break: the cup in the accent colour, with the time beside it */
.break-btn.running {
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  color: var(--primary);
}
.break-btn.running:hover:not(:disabled) {
  background: color-mix(in srgb, var(--primary) 22%, transparent);
  color: var(--primary);
}
.elapsed {
  font-size: 0.875rem;
  font-weight: 600;
}

@media (max-width: 640px) {
  .break-btn {
    height: 34px;
    min-width: 34px;
    border-radius: 17px;
  }
}
</style>
