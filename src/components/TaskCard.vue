<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Plus } from '@lucide/vue'
import { DONE_FOLD_MS, DONE_HOLD_MS } from '@/utils/doneTransition'
import TaskTransportLane from '@/components/task/TaskTransportLane.vue'
import TaskTodoLane from '@/components/task/TaskTodoLane.vue'
import TaskGroupLane from '@/components/task/TaskGroupLane.vue'
import TaskGroupFold from '@/components/task/TaskGroupFold.vue'
import TaskTitle from '@/components/task/TaskTitle.vue'
import TaskTotal from '@/components/task/TaskTotal.vue'
import TaskDoneLane from '@/components/task/TaskDoneLane.vue'
import TaskSwipeHint from '@/components/task/TaskSwipeHint.vue'
import TaskTreeLines from '@/components/task/TaskTreeLines.vue'
import { useIsPhone } from '@/composables/useIsPhone'
import { useSwipe } from '@/composables/useSwipe'
import { tracksTime } from '@/domain/taskTypes'
import type { Tag, Task } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'
import AppTooltip from '@/components/ui/AppTooltip.vue'

const props = defineProps<{
  task: Task
  /** The tracker issue this task came from, if any — renders as a badge. */
  issue?: TaskLink | null
  /**
   * The task's tags, already resolved from its `tagIds` by the host page, so
   * the card only reads them, as it does the issue link.
   */
  tags?: Tag[]
  color: string
  running: boolean
  /** True when any timer is running — gates the "track alongside" affordance. */
  anyRunning: boolean
  /** True when 2+ timers run in parallel (time credited at a divided rate). */
  parallel?: boolean
  totalMs: number
  draggable?: boolean
  dragging?: boolean
  dragOver?: boolean
  /** Nesting level inside a task group (0 = top level): one lane of indent each. */
  depth?: number
  /** True while a dragged task hovers the group zone (card centre). */
  groupTarget?: boolean
  /** Direct children count (0 = not a group head) — gates the collapse toggle. */
  childCount?: number
  /** The row's tree lines, one entry per level (see TaskRow in useTaskGroups). */
  trail?: boolean[]
  /** True when this group head's children are folded away. */
  collapsed?: boolean
  /** True when every open task in this head's group runs: its lane stops them. */
  groupRunning?: boolean
  /** True when the group has an open task that holds time: only then its lane shows. */
  groupTimed?: boolean
  /** briefly flash this card (e.g. when navigated to from the running-task popup) */
  highlight?: boolean
}>()

const emit = defineEmits<{
  rename: [title: string]
  start: []
  stop: []
  trackAlongside: [taskId: string]
  info: []
  'edit-time': []
  'toggle-done': []
  dragstart: [e: DragEvent]
  dragover: [e: DragEvent]
  drop: []
  dragend: []
  ungroup: []
  toggleCollapse: []
  playGroup: []
}>()

const { t } = useI18n()
const editing = ref(false)
/** A phone renames in the info panel, not in the row: a tap anywhere opens it. */
const isPhone = useIsPhone()
/** Extra height while the title is edited (TaskTitle measures it). */
const grow = ref(0)

// ---- swiping, on a phone ----
// Right does what the done lane does; left what the plus does, tracking the
// task alongside the running ones (or starting it, when none runs). A running
// task has nothing to add, so it does not move left.
// A to-do holds no time: no play, no plus, no total, and no swipe to track it.
const timed = computed(() => tracksTime(props.task.taskType))
const card = ref<HTMLElement | null>(null)
const swipe = useSwipe(
  card,
  () => ({
    right: onDoneClick,
    ...(props.running || !timed.value ? {} : { left: () => emit('trackAlongside', props.task.id) }),
  }),
  { follow: 96, distance: 72, enabled: () => isPhone.value && !editing.value },
)

const cardStyle = computed(() => ({
  '--c': props.color,
  '--swipe-x': `${swipe.offset.value.x}px`,
  '--grow': `${grow.value}px`,
  '--depth': props.depth ?? 0,
}))

/** Track alongside only makes sense while another timer runs. */
const canTrackAlongside = computed(() => timed.value && props.anyRunning && !props.running)

// ---- leaving the list ----
// A click on the done lane does not remove the row at once. First a hold: the
// tick lands and the title is struck through, and a second click takes it back.
// Then the row folds shut, and only once it has closed is the host told — so
// the list closes over the gap rather than jumping. See doneTransition.ts.
const leaving = ref(false)
const folding = ref(false)
let leaveTimer: ReturnType<typeof setTimeout> | null = null

function standUp() {
  if (leaveTimer) clearTimeout(leaveTimer)
  leaveTimer = null
  leaving.value = false
  folding.value = false
}
function onDoneClick() {
  if (folding.value) return // too late to take back; the host is about to hear
  if (leaving.value) return standUp() // the second click: not done after all
  leaving.value = true
  leaveTimer = setTimeout(() => {
    folding.value = true
    leaveTimer = setTimeout(() => emit('toggle-done'), DONE_FOLD_MS)
  }, DONE_HOLD_MS)
}
// the host answered, or the row now shows another state: back to full height
watch(() => props.task.done, standUp)
onUnmounted(standUp)

function onCardClick(e: MouseEvent) {
  // `a` covers the issue badge: clicking it should open the issue, not also
  // pop the info drawer behind the newly-opened tab. The title opens the
  // drawer like the rest of the card; renaming is its pencil's (a button).
  if ((e.target as HTMLElement).closest('a, button, input, textarea')) return
  emit('info')
}

/** What a screen reader says for the card: its title, and whether it runs or is done. */
const cardLabel = computed(() => {
  const state = props.running ? t('task.stateRunning') : props.task.done ? t('task.stateDone') : ''
  const title = props.task.title.trim() || t('a11y.unnamedTask')
  return t('task.cardLabel', { title, state })
})

/** Space on the card itself (useTaskListKeys makes it a stop): starts or stops a timed task. */
function onSpace(e: KeyboardEvent) {
  if (e.repeat || !timed.value) return
  if (props.running) emit('stop')
  else emit('start')
}

/** F2 renames the card that holds the focus, as in a file manager. */
function onF2(e: KeyboardEvent) {
  if (isPhone.value || editing.value) return
  e.preventDefault()
  editing.value = true
}
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- the card is keyboard reachable (roving tabindex) and Enter opens it; the click is the mouse route -->
  <li
    ref="card"
    class="task"
    :class="{
      running,
      done: task.done,
      dragging,
      'drag-over': dragOver,
      'group-target': groupTarget,
      highlighted: highlight,
      editing,
      leaving,
      folding,
      swiping: swipe.isSwiping.value,
      'group-head': childCount,
    }"
    :style="cardStyle"
    :data-task-id="task.id"
    data-task-card
    data-test="task-card"
    :aria-label="cardLabel"
    :draggable="(draggable ?? false) && !editing"
    @click="onCardClick"
    @keydown.f2="onF2"
    @keydown.enter.self.exact.prevent="emit('info')"
    @keydown.space.self.exact.prevent="onSpace"
    @dragstart="emit('dragstart', $event)"
    @dragenter.prevent
    @dragover.prevent="emit('dragover', $event)"
    @drop.prevent="emit('drop')"
    @dragend="emit('dragend')"
  >
    <TaskTreeLines
      v-if="trail?.length || (childCount && !collapsed)"
      :trail="trail ?? []"
      :opens="!!childCount && !collapsed"
    />
    <!-- the card-row clips its lanes to the card's corners; the fold chip below
         sits outside it, so it can hang over the bottom border -->
    <div class="card-row">
      <TaskSwipeHint v-if="isPhone" :done="task.done" :alongside="timed" />
      <!-- a group head leads with the whole group's play, then its own -->
      <TaskGroupLane
        v-if="childCount && (groupTimed ?? true)"
        :running="groupRunning ?? false"
        @play="emit('playGroup')"
      />
      <TaskTransportLane
        v-if="timed"
        :running="running"
        :title="task.title"
        @start="emit('start')"
        @stop="emit('stop')"
      />
      <TaskTodoLane v-else />
      <TaskTitle
        v-model:editing="editing"
        :task="task"
        :issue="issue"
        :tags="tags"
        :struck="task.done || leaving"
        :renamable="!isPhone"
        @rename="emit('rename', $event)"
        @grow="grow = $event"
      />
      <TaskTotal
        v-if="timed"
        :total-ms="totalMs"
        :running="running"
        :parallel="parallel"
        :editable="!isPhone"
        @edit="emit('edit-time')"
      />
      <AppTooltip v-if="timed" :label="$t('task.trackAlongside')">
        <button
          class="icon track-alongside"
          :class="{ unavailable: !canTrackAlongside }"
          data-test="track-alongside"
          :style="!canTrackAlongside ? { visibility: 'hidden' } : {}"
          :tabindex="!canTrackAlongside ? -1 : undefined"
          :aria-label="$t('task.trackAlongside')"
          @click.stop="emit('trackAlongside', task.id)"
        >
          <Plus :size="15" />
        </button>
      </AppTooltip>
      <AppTooltip v-if="task.parentId && !task.done" :label="$t('tasks.removeFromGroup')">
        <button
          type="button"
          class="icon ungroup-btn"
          data-test="ungroup"
          :aria-label="$t('tasks.removeFromGroup')"
          @click.stop="emit('ungroup')"
        >
          <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
            <rect
              x="10"
              y="5"
              width="10"
              height="14"
              rx="2"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            />
            <path
              d="M13 12H3m4-4l-4 4 4 4"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </AppTooltip>
      <TaskDoneLane :done="task.done" :leaving="leaving" @click="onDoneClick" />
    </div>
    <TaskGroupFold
      v-if="childCount"
      :count="childCount"
      :collapsed="collapsed ?? false"
      @toggle="emit('toggleCollapse')"
    />
  </li>
</template>

<style scoped>
/* the list moves the focus between cards with the arrow keys (useTaskListKeys) */
.task:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
/* the title's rename pencil (TaskTitle) shows with the card's hover or focus */
.task:hover :deep(.rename),
.task:focus-within :deep(.rename) {
  opacity: 1;
}
/* One fixed height for every card: the title, and under it the tag line when
   there is one (TaskTitle) — without it the title sits in the middle. Nothing
   inside may wrap, except the rename editor, which grows the row by `--grow`
   (set from JS, so the height has two real endpoints and can be animated) and
   gives it back on exit. */
.task {
  --c: var(--primary); /* project color, overridden inline */
  --row-h: 48px;
  /* A lane's width (lane.css). A group head's play sits one lane in, after the
     group's own, so a child indented one lane per level has its play right
     below the head's. */
  --lane-w: 44px;
  --row-gap: var(--space-2);
  --grow: 0px;
  position: relative;
  height: calc(var(--row-h) + var(--grow));
  margin-left: calc(var(--depth, 0) * var(--lane-w));
  padding: 0;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  cursor: pointer;
  /* transition: in task/cardSwipe.css, with the swipe's */
}
/* No horizontal padding: a full-height lane sits flush to either edge, clipped
   to the card's rounded corners here rather than by the card, which leaves the
   card free to show the group's fold chip on its bottom border. */
.card-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--row-gap);
  /* the whole card, whatever layout the list gives the card itself */
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 100%;
  overflow: hidden;
  border-radius: calc(var(--radius) - 1px);
}
/* room under a group head for the half of the fold chip below its border;
   the tree lines (TaskTreeLines) reach down through it */
.task {
  --tail: 0px;
}
.task.group-head {
  --tail: 6px;
  margin-bottom: var(--tail);
}
.task:hover {
  border-color: color-mix(in srgb, var(--c) 35%, var(--border));
}
/* The lanes are targets of their own: hovering one lifts the card's border but
   not its surface, so only the lane itself lights up. */
.task:hover:not(:has(.lane:hover)) {
  background: var(--surface-hover);
}
.task.dragging {
  opacity: 0.5;
}
.task.drag-over {
  border-color: var(--c);
  box-shadow: inset 0 2px 0 0 var(--c);
}
.task.group-target {
  border-color: var(--c);
  background: color-mix(in srgb, var(--c) 10%, var(--surface));
  box-shadow: inset 0 0 0 2px var(--c);
}
.task.running {
  border-color: var(--primary);
  background: color-mix(in srgb, var(--primary) 8%, var(--surface));
}
.task.done {
  background: color-mix(in srgb, var(--surface) 70%, var(--bg));
}
/* navigated to from the running-task popup: amber, distinct from the accent */
.task.highlighted {
  background: color-mix(in srgb, #eab308 22%, var(--surface));
  box-shadow: inset 0 0 0 2px #eab308;
}
/* the done lane's ghosted tick comes forward with the card */
.task:hover :deep(.done-lane svg),
.task:focus-within :deep(.done-lane svg),
.task.running :deep(.done-lane svg) {
  opacity: 1;
}

/* The fold (see onDoneClick): height, border and opacity go to nothing, and
   the negative margin eats the list gap so the next row slides up flush. Late
   in the file on purpose — running / hover border colours share this
   specificity. */
.task.folding {
  --row-h: 0px;
  opacity: 0;
  border-color: transparent;
  margin-bottom: calc(-1 * var(--space-2) - 2px); /* the gap, plus the two borders */
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .task {
    transition-duration: 0.01ms;
  }
}
/* A phone: a shorter row, and the track-alongside slot is given back to the
   title while there is nothing to track alongside (a wide screen keeps it
   reserved, so the columns never shift). */
@media (max-width: 640px) {
  .task {
    --row-h: 44px;
    --lane-w: 36px; /* narrower strips leave the title the room */
    --row-gap: var(--space-1);
  }
  .icon.track-alongside.unavailable {
    display: none;
  }
  /* a 26px circle is a small target for a thumb: an invisible margin takes
     the tap area to the row's full height and over the time beside it (plain
     text here), without moving anything */
  .icon.track-alongside {
    position: relative;
  }
  .icon.track-alongside::after {
    content: '';
    position: absolute;
    inset: -9px -4px -9px -14px;
  }
}
</style>
<style scoped src="./task/cardSwipe.css"></style>
<style scoped src="./task/cardIcon.css"></style>
