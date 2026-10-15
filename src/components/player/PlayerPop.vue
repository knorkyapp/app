<script setup lang="ts">
import { useTimerStore } from '@/stores/timer'
import RunningTimersList from './RunningTimersList.vue'
import RecentTasksList from './RecentTasksList.vue'

// The one popup under the top-bar player, opened from the task name: what
// runs now, then what ran recently.
defineProps<{ now: number }>()
const emit = defineEmits<{ changed: []; open: [taskId: string]; close: [] }>()

const timer = useTimerStore()
</script>

<template>
  <div class="pop player-pop" data-test="player-pop" @click.stop>
    <RunningTimersList
      v-if="timer.runningEntries.length"
      :now="now"
      @changed="emit('changed')"
      @open="(id) => emit('open', id)"
      @close="emit('close')"
    />
    <RecentTasksList :now="now" @changed="emit('changed')" @open="(id) => emit('open', id)" />
  </div>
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
