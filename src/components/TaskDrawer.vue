<script setup lang="ts">
import { useRouter } from 'vue-router'
import { SquareArrowOutUpRight, X } from '@lucide/vue'
import type { Task } from '@/domain/types'
import TaskDetails from '@/components/TaskDetails.vue'
import { useBackCloses } from '@/composables/useBackCloses'

const props = defineProps<{ task: Task }>()
// `timeChanged`: time was added, edited or deleted in the drawer, so a page
// behind it that shows time (a calendar, totals) can load it again
const emit = defineEmits<{ close: []; timeChanged: [] }>()

const router = useRouter()
// Back closes the drawer rather than leaving the page under it
const { release } = useBackCloses(() => emit('close'))

// close the drawer, then open the full-page editor for this task — in the
// drawer's history entry, so Back from the editor returns to the page
function openFull() {
  release()
  emit('close')
  router.replace(`/task/${props.task.id}/edit`)
}
</script>

<template>
  <div class="drawer-scrim" @click.self="emit('close')">
    <aside class="drawer card" role="dialog" aria-modal="true" data-test="task-drawer">
      <header class="drawer-head">
        <button
          class="icon"
          :title="$t('taskInfo.openFull')"
          :aria-label="$t('taskInfo.openFull')"
          data-test="drawer-open-full"
          @click="openFull"
        >
          <SquareArrowOutUpRight :size="16" />
        </button>
        <button
          class="icon"
          :title="$t('common.close')"
          data-test="drawer-close"
          @click="emit('close')"
        >
          <X :size="18" />
        </button>
      </header>

      <TaskDetails
        :task="task"
        @deleted="emit('close')"
        @time-changed="emit('timeChanged')"
      />
    </aside>
  </div>
</template>

<style scoped>
.drawer-scrim {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.35);
  display: flex;
  justify-content: flex-end;
  z-index: 60;
}
.drawer {
  width: min(420px, 100%);
  height: 100%;
  border-radius: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  overflow-y: auto;
  animation: drawer-in 0.18s ease-out;
}
@keyframes drawer-in {
  from {
    transform: translateX(20px);
    opacity: 0.6;
  }
  to {
    transform: translateX(0);
    opacity: 1;
  }
}
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1);
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease,
    transform 0.05s ease;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.icon:active {
  transform: scale(0.9);
}
</style>
