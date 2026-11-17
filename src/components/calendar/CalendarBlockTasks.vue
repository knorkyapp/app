<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useFormat } from '@/composables/useFormat'
import type { BlockTask } from '@/utils/calendarEvents'
import BaseButton from '@/components/ui/BaseButton.vue'

// The tasks of a calendar block that holds several, opened from a click on
// it: each with its time in the block, and a click opens that task.
const props = defineProps<{
  tasks: BlockTask[]
  start: Date
  end: Date
  /** where the block is on screen; the list opens beside it */
  anchor: DOMRect
}>()
const emit = defineEmits<{ select: [taskId: string]; close: [] }>()

const fmt = useFormat()

const WIDTH = 260
const ROW_HEIGHT = 34
const MARGIN = 8

const range = computed(
  () => `${fmt.time(props.start.toISOString())}–${fmt.time(props.end.toISOString())}`,
)

// right of the block, or left of it when there is no room; kept on screen
const style = computed(() => {
  const a = props.anchor
  const height = 40 + props.tasks.length * ROW_HEIGHT
  const right = a.right + MARGIN
  const left =
    right + WIDTH <= window.innerWidth - MARGIN ? right : Math.max(MARGIN, a.left - WIDTH - MARGIN)
  const top = Math.max(MARGIN, Math.min(a.top, window.innerHeight - height - MARGIN))
  return { top: `${top}px`, left: `${left}px`, width: `${WIDTH}px` }
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
const onWindowChange = () => emit('close')
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', onWindowChange)
  window.addEventListener('scroll', onWindowChange, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onWindowChange)
  window.removeEventListener('scroll', onWindowChange, true)
})
</script>

<template>
  <Teleport to="body">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions, vuejs-accessibility/click-events-have-key-events -- the backdrop click is the mouse route; Escape closes the dialog -->
    <div class="backdrop" data-test="block-tasks-backdrop" @click="emit('close')" />
    <div
      class="block-tasks"
      role="dialog"
      :aria-label="$t('calendar.blockTasks', { range })"
      :style="style"
      data-test="block-tasks"
    >
      <p class="head muted">{{ range }}</p>
      <ul>
        <li v-for="t in tasks" :key="t.taskId">
          <BaseButton
            variant="plain"
            class="row"
            :style="t.color ? { '--blk-color': t.color } : undefined"
            data-test="block-task"
            @click="emit('select', t.taskId)"
          >
            <span class="name">{{ t.title }}</span>
            <span class="ms">{{ fmt.duration(t.ms) }}</span>
          </BaseButton>
        </li>
      </ul>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
.block-tasks {
  position: fixed;
  z-index: 91;
  padding: var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.head {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  border: none;
  border-left: 3px solid var(--blk-color, var(--primary));
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.82rem;
  text-align: left;
  cursor: pointer;
}
.row:hover,
.row:focus-visible {
  background: var(--surface-hover);
  filter: none;
}
.name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.ms {
  flex: none;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}
</style>
