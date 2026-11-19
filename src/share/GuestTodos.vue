<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ChevronRight } from '@lucide/vue'
import GuestTaskCard from './GuestTaskCard.vue'
import type { GuestTask } from './useGuestPage'
import { guestTree, type GuestRow } from './guestTree'
import BaseButton from '@/components/ui/BaseButton.vue'

// One list of the guest's page: the open to-dos or the done ones, as cards.
// A foldable list starts folded under a pill with its count, as the done
// tasks do in the app (DoneSection). A tree list hangs to-dos under the to-do
// they belong to, each head folding its own away; the done list stays flat,
// as in the app.
const props = defineProps<{
  title: string
  tasks: GuestTask[]
  busy: Set<string>
  test: string
  foldable?: boolean
  tree?: boolean
}>()
const emit = defineEmits<{
  toggle: [task: GuestTask]
  rename: [task: GuestTask, title: string]
  open: [task: GuestTask]
}>()

const shown = ref(!props.foldable)
const listId = useId()
/** The group heads folded away on this visit. */
const folded = ref(new Set<string>())

const rows = computed<GuestRow[]>(() =>
  props.tree
    ? guestTree(props.tasks, folded.value)
    : props.tasks.map((task) => ({ task, depth: 0, childCount: 0, trail: [] })),
)

function fold(id: string): void {
  const next = new Set(folded.value)
  if (!next.delete(id)) next.add(id)
  folded.value = next
}
</script>

<template>
  <section v-if="tasks.length" class="list" :class="{ shown }" :data-test="test">
    <h2 v-if="foldable">
      <BaseButton
        variant="plain"
        class="fold"
        :aria-expanded="shown"
        :aria-controls="listId"
        :data-test="`${test}-fold`"
        @click="shown = !shown"
      >
        <ChevronRight class="chev" :size="16" aria-hidden="true" />
        <span>{{ title }}</span>
        <span class="count">{{ tasks.length }}</span>
      </BaseButton>
    </h2>
    <h2 v-else>{{ title }}</h2>
    <ul v-show="shown" :id="listId" class="todos">
      <GuestTaskCard
        v-for="row in rows"
        :key="row.task.id"
        :task="row.task"
        :busy="busy.has(row.task.id)"
        :depth="row.depth"
        :trail="row.trail"
        :child-count="row.childCount"
        :folded="folded.has(row.task.id)"
        @toggle="emit('toggle', row.task)"
        @rename="emit('rename', row.task, $event)"
        @open="emit('open', row.task)"
        @fold="fold(row.task.id)"
      />
    </ul>
  </section>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
h2 {
  margin: 0;
  font-size: 1rem;
}
/* the app's Done pill: a chevron, the name and a count, all one button */
.fold {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin-left: calc(-1 * var(--space-2));
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
  border: none;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: background 0.12s ease;
}
.fold:hover {
  background: var(--surface-hover);
}
.chev {
  color: var(--text-muted);
  transition: transform 0.18s ease;
}
.shown .chev {
  transform: rotate(90deg);
}
.count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.25rem;
  height: 1.25rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 700;
}
.todos {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
@media (prefers-reduced-motion: reduce) {
  .chev {
    transition: none;
  }
}
</style>
