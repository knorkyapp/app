<script setup lang="ts">
import { computed } from 'vue'
import { MonitorSmartphone, Plug, Sparkles } from '@lucide/vue'
import type { TimeEntry } from '@/domain/types'
import { elsewhereLabelKey } from '@/sync/assistant'

// Who runs a timer this device does not own, as an icon: the words are long
// and crowd a player row. They stay in the tooltip and for screen readers.
const props = defineProps<{ entry: Pick<TimeEntry, 'ownerDeviceId'> }>()

const key = computed(() => elsewhereLabelKey(props.entry))
const icon = computed(() =>
  key.value === 'timer.runningViaAssistant'
    ? Sparkles
    : key.value === 'timer.runningViaApi'
      ? Plug
      : MonitorSmartphone,
)
</script>

<template>
  <span
    class="elsewhere-mark"
    role="img"
    :title="$t(key)"
    :aria-label="$t(key)"
    data-test="running-elsewhere"
  >
    <component :is="icon" :size="14" aria-hidden="true" />
  </span>
</template>

<style scoped>
/* Quiet on purpose: this is context, not a warning. */
.elsewhere-mark {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  color: var(--text-muted);
  vertical-align: middle;
}
</style>
