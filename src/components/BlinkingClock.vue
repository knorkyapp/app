<script setup lang="ts">
import { computed } from 'vue'
import { millisecondsToTimeBreakdown, formatTimeBreakdown } from '@/vendor/useResilientTimer'

// Live running clock reusing useResilientTimer's formatter: hours:minutes (no
// seconds) with a colon that blinks ~once a second (the formatter swaps ':' for
// a space when seconds are hidden). `ms` updates every frame, so it animates.
const props = defineProps<{ ms: number }>()

const text = computed(() => {
  const bd = millisecondsToTimeBreakdown(props.ms)
  // Under a minute, show the bare second count with an "s" suffix (e.g. "45s") so
  // the unit is clear; a minute or more uses the blinking h:mm formatter.
  if (props.ms < 60_000) return `${bd.seconds}s`
  return formatTimeBreakdown(bd, {
    showHours: true,
    showSeconds: false,
    hoursPad: 1,
  })
})
</script>

<template>
  <span class="clock">{{ text }}</span>
</template>

<style scoped>
.clock {
  font-variant-numeric: tabular-nums;
  white-space: pre; /* keep the colon↔space blink from collapsing */
}
</style>
