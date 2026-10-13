<script setup lang="ts">
import { computed } from 'vue'
import { formatBlinkingClock, millisecondsToTimeBreakdown } from '@/utils/duration'

// Live running clock: hours:minutes (no seconds) with a colon that blinks about
// once a second. `ms` updates every frame, so it animates.
const props = defineProps<{ ms: number }>()

// Under a minute, show the bare second count with an "s" suffix (e.g. "45s") so
// the unit is clear; a minute or more uses the blinking h:mm clock.
const text = computed(() =>
  props.ms < 60_000
    ? `${millisecondsToTimeBreakdown(props.ms).seconds}s`
    : formatBlinkingClock(props.ms),
)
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
