<script setup lang="ts">
import { useTimerStore } from '@/stores/timer'
import AppPopoverContent from '@/components/ui/AppPopoverContent.vue'
import RunningTimersList from './RunningTimersList.vue'
import RecentTasksList from './RecentTasksList.vue'

// The one popup under the top-bar player, opened from the task name: what
// runs now, then what ran recently. Inside the player's `PopoverRoot`
// (NowPlaying), which places it against the pill.
const props = defineProps<{
  now: number
  /** The pill the popup hangs from. Its play and pause button sits outside
   *  the popup, yet pressing it pauses or resumes and leaves the popup open. */
  pill?: HTMLElement | null
}>()
const emit = defineEmits<{ changed: []; open: [taskId: string]; close: [] }>()

const timer = useTimerStore()

function keepOpenForPill(event: Event) {
  if (event.target instanceof Node && props.pill?.contains(event.target)) event.preventDefault()
}
</script>

<template>
  <AppPopoverContent align="start" :side-offset="6" @interact-outside="keepOpenForPill">
    <div class="pop player-pop" data-test="player-pop">
      <RunningTimersList
        v-if="timer.runningEntries.length"
        :now="now"
        @changed="emit('changed')"
        @open="(id) => emit('open', id)"
        @close="emit('close')"
      />
      <RecentTasksList :now="now" @changed="emit('changed')" @open="(id) => emit('open', id)" />
    </div>
  </AppPopoverContent>
</template>

<style scoped src="./pop.css"></style>
<style scoped>
/* the line between what runs and what ran */
.running-list + .recent-list {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}
</style>
