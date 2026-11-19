<script setup lang="ts">
import { ref } from 'vue'
import { PanelTopOpen } from '@lucide/vue'
import TaskTodoLane from '@/components/task/TaskTodoLane.vue'
import TaskTitle from '@/components/task/TaskTitle.vue'
import TaskDoneLane from '@/components/task/TaskDoneLane.vue'
import TaskTreeLines from '@/components/task/TaskTreeLines.vue'
import TaskGroupFold from '@/components/task/TaskGroupFold.vue'
import type { GuestTask } from './useGuestPage'
import BaseButton from '@/components/ui/BaseButton.vue'

// A guest's to-do, drawn like a to-do card in the app (TaskCard): the to-do
// mark, the title renamed in place from its pencil, and the done lane. Only
// what a guest may do: no timer, no time. Opening it shows its details, read
// only (GuestTaskDetails): from its own button, or a click anywhere else on
// the card, as a task card opens in the app. An open to-do with to-dos under
// it is a group head, drawn and folded as in the app (tree lines, fold chip).
const props = defineProps<{
  task: GuestTask
  busy: boolean
  /** Nesting level: one lane of indent each. */
  depth?: number
  /** One entry per level, for the tree lines (GuestRow). */
  trail?: boolean[]
  /** Open to-dos directly under it: more than 0 makes it a group head. */
  childCount?: number
  folded?: boolean
}>()
const emit = defineEmits<{ toggle: []; rename: [title: string]; open: []; fold: [] }>()

const editing = ref(false)
/** Extra height while the title is edited (TaskTitle measures it). */
const grow = ref(0)

/**
 * What TaskTitle reads: the title, and the due date under it as in the app.
 * It also marks a non-billable task: none here.
 */
const shown = () => ({
  title: props.task.title,
  billable: true,
  dueDate: props.task.dueDate,
  done: props.task.done,
})

/** The mouse route: a click on the card, not on one of its buttons or the editor. */
function onCardClick(event: MouseEvent): void {
  if (editing.value) return
  if ((event.target as Element).closest('button, textarea, a')) return
  emit('open')
}
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions, vuejs-accessibility/click-events-have-key-events -- the click is the mouse route; the keyboard's is the details button -->
  <li
    class="task"
    :class="{ done: task.done, 'group-head': childCount }"
    :style="{ '--grow': `${grow}px`, '--depth': depth ?? 0 }"
    data-test="guest-todo"
    @click="onCardClick"
  >
    <TaskTreeLines
      v-if="trail?.length || (childCount && !folded)"
      :trail="trail ?? []"
      :opens="!!childCount && !folded"
    />
    <div class="card-row">
      <TaskTodoLane />
      <TaskTitle
        v-model:editing="editing"
        :task="shown()"
        :struck="task.done || busy"
        renamable
        @rename="emit('rename', $event)"
        @grow="grow = $event"
      />
      <BaseButton
        variant="ghost"
        size="sm"
        icon
        class="open"
        :title="$t('share.guest.details', { task: task.title })"
        :aria-label="$t('share.guest.details', { task: task.title })"
        data-test="guest-open-details"
        @click="emit('open')"
      >
        <PanelTopOpen :size="15" />
      </BaseButton>
      <TaskDoneLane :done="task.done" :leaving="busy" @click="emit('toggle')" />
    </div>
    <TaskGroupFold
      v-if="childCount"
      :count="childCount"
      :collapsed="folded ?? false"
      @toggle="emit('fold')"
    />
  </li>
</template>

<style scoped src="../components/task/cardBase.css"></style>
<style scoped>
.task {
  --tail: 0px;
  cursor: pointer; /* a click opens the to-do's details */
  transition: height 0.22s cubic-bezier(0.4, 0, 0.2, 1);
}
/* room under a group head for the half of the fold chip below its border,
   as in the app (TaskCard) */
.task.group-head {
  --tail: 6px;
  margin-bottom: var(--tail);
}
.task.done {
  background: color-mix(in srgb, var(--surface) 70%, var(--bg));
}
/* A phone has no hover to bring the pencil and the tick forward: they stay. */
.open {
  opacity: 0;
}
.task:hover .open,
.task:focus-within .open {
  opacity: 1;
}
@media (hover: none) {
  .task .open,
  .task :deep(.rename),
  .task :deep(.done-lane svg) {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .task {
    transition-duration: 0.01ms;
  }
}
</style>
