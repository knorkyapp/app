<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import GuestTaskCard from './GuestTaskCard.vue'
import type { GuestTask } from './useGuestPage'
import { treeRows, type TreeRow } from '@/utils/taskTree'
import FoldPill from '@/components/tasks/FoldPill.vue'

// One list of the guest's page: the open to-dos or the done ones, as cards.
// A foldable list starts folded under the app's Done pill (FoldPill), with
// its count. A tree list hangs to-dos under the to-do
// they belong to, each head folding its own away; the done list stays flat,
// as in the app.
const props = defineProps<{
  title: string
  tasks: GuestTask[]
  busy: Set<string>
  test: string
  foldable?: boolean
  tree?: boolean
  /** Every to-do of the page, done ones too: where a tree looks parents up. */
  parents?: GuestTask[]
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

const rows = computed<TreeRow<GuestTask>[]>(() =>
  props.tree
    ? treeRows(
        props.tasks.filter((t) => !t.done),
        props.parents ?? props.tasks,
        folded.value,
      )
    : props.tasks.map((task) => ({ task, depth: 0, childCount: 0, trail: [] })),
)

function fold(id: string): void {
  const next = new Set(folded.value)
  if (!next.delete(id)) next.add(id)
  folded.value = next
}
</script>

<template>
  <section v-if="tasks.length" class="list" :data-test="test">
    <h2 v-if="foldable">
      <FoldPill
        :label="title"
        :count="tasks.length"
        :open="shown"
        :controls="listId"
        :data-test="`${test}-fold`"
        @toggle="shown = !shown"
      />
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
.todos {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
