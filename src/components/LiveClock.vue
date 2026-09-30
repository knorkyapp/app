<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import type { ClockStyle } from '@/styles/clock'
import BlinkingClock from '@/components/BlinkingClock.vue'
import SegmentClock from '@/components/SegmentClock.vue'

// Every live running clock in the app renders through here, so the "clock style"
// setting reaches all of them at once. Both styles show the same reading and
// blink the same colon — only the drawing differs.
const props = defineProps<{
  ms: number
  /**
   * Overrides the setting; only the settings page's own preview passes it.
   * Named `variant` rather than `style` because Vue reserves `style` for the
   * native attribute and would never deliver it as a prop.
   */
  variant?: ClockStyle
}>()

const settings = useSettingsStore()
</script>

<template>
  <SegmentClock v-if="(props.variant ?? settings.clockStyle) === 'segment'" :ms="ms" />
  <BlinkingClock v-else :ms="ms" />
</template>
