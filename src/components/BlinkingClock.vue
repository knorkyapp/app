<script setup lang="ts">
import { computed } from 'vue'
import { formatBlinkingClock, millisecondsToTimeBreakdown } from '@/utils/duration'

// Live running clock: hours:minutes (no seconds) with a colon that blinks about
// once a second. `ms` updates every frame, so it animates.
const props = defineProps<{ ms: number }>()

// Under a minute, show the bare second count with an "s" suffix (e.g. "45s") so
// the unit is clear; a minute or more uses the blinking h:mm clock. The
// formatter blinks by swapping ':' for ' ', but a space is narrower than a
// colon and the minutes would jump: the colon stays, and only fades out.
const parts = computed(() => {
  if (props.ms < 60_000) return null
  const text = formatBlinkingClock(props.ms)
  return { hours: text.slice(0, -3), on: text.at(-3) === ':', minutes: text.slice(-2) }
})
const seconds = computed(() => `${millisecondsToTimeBreakdown(props.ms).seconds}s`)
</script>

<template>
  <span v-if="parts" class="clock"
    >{{ parts.hours
    }}<span class="colon" :class="{ off: !parts.on }" data-test="clock-colon">:</span
    >{{ parts.minutes }}</span
  >
  <span v-else class="clock">{{ seconds }}</span>
</template>

<style scoped>
.clock {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.colon.off {
  opacity: 0;
}
</style>
