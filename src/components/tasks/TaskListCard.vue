<script setup lang="ts">
import { computed } from 'vue'
import TaskCard from '@/components/TaskCard.vue'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useTagsStore } from '@/stores/tags'
import { useViewStore } from '@/stores/view'
import { useTaskList } from './taskListContext'
import type { Tag, Task } from '@/domain/types'

// One card of the tasks page. An open task comes with its place in the tree
// (`row`), which makes it draggable, foldable and ungroupable; a done one
// comes without.
const props = defineProps<{
  task: Task
  color: string
  row?: { depth: number; childCount: number; trail: boolean[] }
  /** Its project and why it is listed, on a page that mixes projects (My Day). */
  context?: string
  /** The page shows its own My Day sun (TaskCard). */
  myDayButton?: boolean
}>()
defineSlots<{ actions?(): unknown }>()

const list = useTaskList()
const taskLinks = useTaskLinksStore()
const tags = useTagsStore()
const view = useViewStore()

// A task stores tag ids only, so the card is handed the tags themselves. Ids
// with no tag behind them (a deleted tag, or a list not loaded yet) are dropped
// rather than shown raw — a bare uuid on a card says nothing to anyone.
const cardTags = computed<Tag[]>(() =>
  (props.task.tagIds ?? []).flatMap((id) => {
    const tag = tags.lookup.get(id)
    return tag ? [tag] : []
  }),
)

const treeProps = computed(() => {
  if (!props.row) return {}
  const id = props.task.id
  const over = list.dragOverId.value === id
  return {
    depth: props.row.depth,
    childCount: props.row.childCount,
    trail: props.row.trail,
    collapsed: view.collapsedGroups.has(id),
    groupRunning: props.row.childCount > 0 && list.isGroupRunning(id),
    groupTimed: props.row.childCount > 0 && list.hasTimedTasks(id),
    draggable: list.canDrag.value,
    dragging: list.draggingId.value === id,
    dragOver: over && list.dragZone.value !== 'group',
    groupTarget: over && list.dragZone.value === 'group',
  }
})

const treeListeners = computed(() => {
  if (!props.row) return {}
  const task = props.task
  return {
    ungroup: () => list.ungroup(task),
    dragstart: (e: DragEvent) => list.dragStart(e, task),
    dragover: (e: DragEvent) => list.dragOver(e, task),
    drop: () => list.drop(task),
    dragend: () => list.dragEnd(),
    toggleCollapse: () => view.toggleGroup(task.id),
    playGroup: () => list.playGroup(task.id),
  }
})
</script>

<template>
  <TaskCard
    :task="task"
    :issues="taskLinks.linksFor(task.id)"
    :tags="cardTags"
    :color="color"
    :running="list.isRunning(task.id)"
    :any-running="list.anyRunning.value"
    :parallel="list.parallel.value"
    :total-ms="list.totalMs(task.id)"
    :highlight="view.highlightTaskId === task.id"
    :context="context"
    :my-day-button="myDayButton"
    v-bind="treeProps"
    @rename="list.rename(task, $event)"
    @start="list.play(task.id)"
    @stop="list.play(task.id)"
    @track-alongside="list.trackAlongside"
    @info="list.info(task)"
    @edit-time="list.editTime(task)"
    @toggle-done="list.toggleDone(task)"
    v-on="treeListeners"
  >
    <template v-if="$slots.actions" #actions><slot name="actions" /></template>
  </TaskCard>
</template>
