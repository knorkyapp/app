<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Plus, Minus, Check, RotateCcw } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import { DONE_FOLD_MS, DONE_HOLD_MS } from '@/utils/doneTransition'
import { fitEditor } from '@/utils/editorFit'
import { firstLine, isCommitEnter } from '@/utils/textarea'
import IssueBadge from '@/components/IssueBadge.vue'
import type { Tag, Task } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'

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
  /** Nesting level inside a task group (0 = top level) — drives the indent. */
  depth?: number
  /** True while a dragged task hovers the group zone (card centre). */
  groupTarget?: boolean
  /** Direct children count (0 = not a group head) — gates the collapse toggle. */
  childCount?: number
  /** True when this group head's children are folded away. */
  collapsed?: boolean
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
}>()

const fmt = useFormat()

// in-place title editing (local to the card)
const editing = ref(false)
const editTitle = ref('')
const editEl = ref<HTMLTextAreaElement | null>(null)

/** Extra height the row takes on so the whole title fits while it is edited. */
const grow = ref(0)

/** Past this the editor scrolls: a rename shouldn't be able to eat the list. */
const MAX_LINES = 6

/**
 * The row is a fixed height everywhere else — but a title too long for one line
 * can't be edited in a box that hides most of it, so the editor wraps and the
 * card lends it the height, animated (see `--grow` in the styles below).
 */
function autosize(el: HTMLTextAreaElement | null = editEl.value) {
  if (!el) return
  const cs = getComputedStyle(el)
  el.style.height = 'auto' // measure from scratch, so deleting text shrinks too
  const fit = fitEditor({
    scrollHeight: el.scrollHeight,
    lineHeight: parseFloat(cs.lineHeight),
    paddingY: parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom),
    borderY: parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth),
    maxLines: MAX_LINES,
  })
  if (!fit) return
  el.style.height = `${fit.height}px`
  grow.value = fit.grow
}

const vEdit = {
  mounted: (el: HTMLTextAreaElement) => {
    editEl.value = el
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    autosize(el)
  },
  unmounted: () => {
    editEl.value = null
  },
}

const cardStyle = computed(() => ({
  '--c': props.color,
  '--grow': `${grow.value}px`,
  '--indent': `${(props.depth ?? 0) * 18}px`,
}))

function beginEdit() {
  editing.value = true
  editTitle.value = props.task.title
}
function endEdit() {
  editing.value = false
  grow.value = 0 // animates the row back down to a single line
}
function cancelEdit() {
  endEdit()
}
function saveEdit() {
  if (!editing.value) return
  const title = editTitle.value.trim()
  endEdit()
  if (title === '' || title === props.task.title) return
  emit('rename', title)
}
// Enter saves; Shift+Enter breaks the line and the editor grows with it
function onEditKeydown(e: KeyboardEvent) {
  if (!isCommitEnter(e)) return
  e.preventDefault()
  saveEdit()
}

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
  // pop the info drawer behind the newly-opened tab.
  if ((e.target as HTMLElement).closest('a, button, input, textarea, .task-title')) return
  emit('info')
}
</script>

<template>
  <li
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
    }"
    :style="cardStyle"
    :data-task-id="task.id"
    data-test="task-card"
    :draggable="(draggable ?? false) && !editing"
    @click="onCardClick"
    @dragstart="emit('dragstart', $event)"
    @dragenter.prevent
    @dragover.prevent="emit('dragover', $event)"
    @drop.prevent="emit('drop')"
    @dragend="emit('dragend')"
  >
    <!-- collapse: only a group head renders a toggle; +/- folds its children -->
    <button
      v-if="childCount"
      type="button"
      class="icon collapse-btn"
      data-test="collapse-group"
      :title="collapsed ? $t('tasks.expandGroup') : $t('tasks.collapseGroup')"
      @click.stop="emit('toggleCollapse')"
    >
      <Plus v-if="collapsed" :size="16" />
      <Minus v-else :size="16" />
    </button>
    <!-- transport: play/stop in the leading column, softly-rounded neutral glyphs -->
    <button
      v-if="running"
      type="button"
      class="lane transport stop"
      data-test="stop"
      :title="$t('top.stopTimer')"
      @click="emit('stop')"
    >
      <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="7" y="7" width="10" height="10" rx="2.5" />
      </svg>
    </button>
    <button
      v-else
      type="button"
      class="lane transport start"
      data-test="start"
      :title="$t('tasks.startTimer')"
      @click="emit('start')"
    >
      <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <polygon
          points="9,6.5 17.5,12 9,17.5"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linejoin="round"
        />
      </svg>
    </button>

    <div class="stack">
      <textarea
        v-if="editing"
        v-model="editTitle"
        v-edit
        rows="1"
        class="title-edit"
        data-test="edit-title"
        @input="autosize()"
        @keydown="onEditKeydown"
        @keyup.escape="cancelEdit"
        @blur="saveEdit"
      />
      <!-- The tooltip carries the full title rather than the rename hint: in a
           list that truncates, reading the whole name is what the pointer is for.
           Renaming stays discoverable through the text cursor and hover tint.
           A multi-line title shows its first line — the row has room for one. -->
      <span
        v-else
        class="task-title"
        data-test="task-title"
        :title="task.title"
        @click="beginEdit"
        >{{ firstLine(task.title) }}</span
      >

      <!-- Rendered even with nothing in it: the tag line is what would otherwise
           make a tagged row taller than a plain one, so its height is reserved on
           every card and the list keeps one rhythm. -->
      <div class="task-meta" data-test="task-meta">
        <span v-if="!task.billable" class="chip">{{ $t('tasks.nonBillable') }}</span>
        <IssueBadge v-if="issue" :link="issue" />
        <span
          v-for="tag in tags ?? []"
          :key="tag.id"
          class="chip tag-chip"
          data-test="task-tag"
          :style="{ '--tc': tag.color }"
          :title="tag.name"
          >{{ tag.name }}</span
        >
      </div>
    </div>

    <button
      type="button"
      class="task-total"
      :class="{ live: running, parallel: running && parallel }"
      data-test="task-total"
      :disabled="running"
      :title="running ? $t('tasks.totalTracked') : $t('tasks.editTime')"
      @click="emit('edit-time')"
    >
      <!-- always rendered so its width + the flex gap are reserved; hidden
           (not removed) when idle, so the total doesn't shift on start/stop -->
      <span class="live-dot" :class="{ 'is-hidden': !running }" aria-hidden="true" />
      <span class="total-val">{{ fmt.duration(totalMs) }}</span>
    </button>

    <button
      class="icon track-alongside"
      data-test="track-alongside"
      :style="!anyRunning || running ? { visibility: 'hidden' } : {}"
      :tabindex="!anyRunning || running ? -1 : undefined"
      :title="$t('task.trackAlongside')"
      @click.stop="emit('trackAlongside', task.id)"
    >
      <Plus :size="15" />
    </button>

    <button
      v-if="task.parentId && !task.done"
      type="button"
      class="icon ungroup-btn"
      data-test="ungroup"
      :title="$t('tasks.removeFromGroup')"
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

    <!-- done: the transport's mirror at the tail — a full-height lane, so the
         whole strip is the target, not just the glyph -->
    <button
      type="button"
      class="lane done-lane"
      data-test="done"
      :title="task.done ? $t('tasks.markNotDone') : $t('tasks.markDone')"
      :aria-pressed="leaving"
      @click="onDoneClick"
    >
      <component :is="task.done ? RotateCcw : Check" :size="16" />
    </button>
  </li>
</template>

<style scoped>
/* Two lines, one fixed height: the title, and under it the tag line — which is
   reserved whether or not there are tags, so a card with an issue badge is
   exactly as tall as one without. Nothing inside may wrap — the one exception
   being the rename editor, which grows the row by `--grow` (set from JS, so the
   height has two real endpoints and can be animated) and gives it back on exit. */
.task {
  --c: var(--primary); /* project color, overridden inline */
  --row-h: 48px;
  --grow: 0px;
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: calc(var(--row-h) + var(--grow));
  margin-left: var(--indent, 0px);
  /* no horizontal padding: a full-height lane sits flush to either edge
     (transport left, done right), clipped to the card's rounded corners by the
     overflow below */
  padding: 0;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  cursor: pointer;
  transition:
    background 0.12s ease,
    border-color 0.12s ease,
    opacity 0.22s ease,
    height 0.22s cubic-bezier(0.4, 0, 0.2, 1),
    margin-bottom 0.22s cubic-bezier(0.4, 0, 0.2, 1);
}
.task:hover {
  border-color: color-mix(in srgb, var(--c) 35%, var(--border));
}
/* The lanes are targets of their own: hovering one lifts the card's border but
   not its surface, so only the lane itself lights up. The middle of the card
   still lifts as a whole. */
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
/* highlight when navigated to from the running-task popup (held briefly, then cleared) */
.task.highlighted {
  /* attention-grabbing amber/yellow, distinct from the primary accent */
  background: color-mix(in srgb, #eab308 22%, var(--surface));
  box-shadow: inset 0 0 0 2px #eab308;
}
.task.done .task-title {
  text-decoration: line-through;
  color: var(--text-muted);
}

/* ---- lanes: full-height strips at either end of the card, not round
       buttons — they read as part of the card's structure rather than controls
       dropped into it. The transport leads, the done toggle trails. ---- */
.lane {
  position: relative;
  flex: 0 0 auto;
  align-self: stretch;
  width: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  cursor: pointer;
  transition:
    color 0.15s ease,
    background 0.15s ease;
}
/* The lane's divider is drawn, not bordered: a hairline 75% of the card's
   height, centred, so it stops short of the card's own edge and reads as a
   separator inside the card rather than a second wall. */
.lane::after {
  content: '';
  position: absolute;
  top: 12.5%;
  height: 75%;
  width: 1px;
  background: var(--border);
}
.transport {
  color: var(--text);
}
.transport::after {
  right: 0;
}
.glyph {
  width: 18px;
  height: 18px;
  fill: currentColor; /* solid play/stop with gently rounded corners */
}
/* the card stays on its plain surface while a lane is hovered, so this wash is
   the only thing that lights up */
.transport:hover {
  background: color-mix(in srgb, var(--c) 16%, transparent);
}
.task.running .transport {
  background: color-mix(in srgb, var(--primary) 12%, var(--surface));
  color: var(--primary);
}

/* ---- title over tags ---- */
/* basis 0 (not auto): the column's width comes from the space left over, not
   from the title's own length — so a short and a long title lay out the row
   identically, and the columns to the right never move between rows. */
.stack {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
}
.task-title {
  /* regular weight, not 500: at this size the heavier stem reads as bold and
     makes every row shout at the same volume */
  font-weight: 400;
  font-size: 0.8125rem;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: text;
  padding: 2px 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  user-select: none;
}
.task-title:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
}
/* the editor opens in the same box as the span it replaces — same width, font,
   padding and border width — and from there wraps to as many lines as the title
   needs (up to MAX_LINES, after which it scrolls), in step with the row's own
   height so the two never disagree mid-animation */
.title-edit {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  display: block;
  font: inherit;
  font-weight: 400;
  font-size: 0.8125rem;
  line-height: 1.2;
  padding: 2px 4px;
  border: 1px solid var(--primary);
  border-radius: var(--radius-sm);
  resize: none;
  overflow-y: auto;
  scrollbar-width: thin;
  transition: height 0.22s cubic-bezier(0.4, 0, 0.2, 1);
}

/* ---- meta line: issue badge, tags, non-billable ---- */
/* A fixed height, held even when empty — that reservation is what keeps every
   card the same height. Overflow is clipped rather than wrapped for the same
   reason: a second tag line would grow the card. */
.task-meta {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  height: 16px;
  min-width: 0;
  padding-left: 4px; /* line the tags up with the title's own text inset */
  overflow: hidden;
}
.task-meta > * {
  flex: 0 0 auto;
}
/* the global .chip is sized for a form control; on this line it has 16px to
   live in, so it trades padding for the room */
.task-meta .chip {
  height: 16px;
  padding: 0 5px;
  font-size: 0.68rem;
  /* Exactly the content box (16px less the two borders), so the line box fills
     the pill and the font's own half-leading does the centring. With
     line-height:1 the line box is ~11px inside 14px and flex centring has to
     split the remaining 1.56px, a fraction the compositor rounds, which tips
     the text off its centre. */
  line-height: 14px;
}
/* A tag carries its own colour, so it is a soft wash of it rather than an
   outlined pill — that wash is the only thing telling two tags apart at this
   size, and an outline on top of it reads as noise. The border stays, but
   transparent, so the chip keeps the same height as its outlined neighbours. */
.task-meta .tag-chip {
  max-width: 9ch; /* a long tag name may not push the issue badge out of view */
  overflow: hidden;
  text-overflow: ellipsis;
  border-color: transparent;
  background: color-mix(in srgb, var(--tc) 22%, transparent);
  color: color-mix(in srgb, var(--tc) 72%, var(--text));
  font-weight: 500;
}

.task-total {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1);
  /* a fixed column so every row's duration lines up, like a track length */
  min-width: 66px;
  border: 1px solid transparent;
  background: transparent;
  font: inherit;
  font-weight: 500;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  font-size: 0.82rem;
  white-space: nowrap;
  /* No padding here: the button is a fixed-width column holding a right-aligned
     number and a reserved slot for the live dot, so tinting the button itself
     would paint a box far wider than the text it belongs to. The padding, and
     with it the hover tint, sits on the value instead, while the whole column
     stays clickable. */
  padding: 0;
  cursor: pointer;
  transition: color 0.18s ease;
}
.total-val {
  padding: 2px var(--space-2);
  border-radius: var(--radius-sm);
  transition:
    background 0.12s ease,
    color 0.18s ease;
}
.task-total:hover:not(:disabled) .total-val {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}
.task-total:disabled {
  cursor: default;
}
/* running: same "7m" format, just a touch bolder + accent colored (no size
   change, so the value barely moves when a timer starts) */
.task-total.live {
  color: var(--primary);
  font-weight: 600;
  animation: total-pop 0.34s cubic-bezier(0.34, 1.56, 0.64, 1);
}
/* several timers at once -> divided rate, shown in italic */
.task-total.parallel {
  font-style: italic;
}
@keyframes total-pop {
  0% {
    transform: scale(1);
  }
  45% {
    transform: scale(1.14);
  }
  100% {
    transform: scale(1);
  }
}
/* a gentle "it's live" pulse */
.live-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--primary);
  animation: live-pulse 1.6s ease-in-out infinite;
}
/* idle: keep the reserved space (dot + flex gap) but hide the dot, so the
   total value stays put whether or not a timer is running */
.live-dot.is-hidden {
  visibility: hidden;
  animation: none;
}
@keyframes live-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.8);
  }
}
@media (prefers-reduced-motion: reduce) {
  .task-total.live {
    animation: none;
  }
  .live-dot {
    animation: none;
  }
  .task,
  .title-edit {
    transition-duration: 0.01ms;
  }
}

.icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    transform 0.13s cubic-bezier(0.34, 1.56, 0.64, 1),
    background 0.12s ease,
    color 0.12s ease,
    opacity 0.12s ease;
}
.icon:hover:not(:disabled) {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}
.icon:active:not(:disabled) {
  transform: scale(0.9);
  transition-duration: 0.04s;
}

.done-lane {
  color: var(--text-muted);
}
.done-lane::after {
  left: 0;
}
.done-lane:hover {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}
/* The glyph (not the lane — its border must stay) is faded rather than hidden
   until the row is hovered: a ghosted check still tells a first-time user the
   control is there. */
.done-lane svg {
  opacity: 0.45;
  transition: opacity 0.12s ease;
}
.task:hover .done-lane svg,
.task:focus-within .done-lane svg,
.task.running .done-lane svg {
  opacity: 1;
}

.icon.track-alongside {
  color: var(--primary);
}
.icon.track-alongside:hover {
  background: var(--primary-soft);
  color: var(--primary);
}

/* the collapse toggle leads the row on group heads; childless tasks render
   none, so plain cards keep their shape */
.icon.collapse-btn {
  margin-left: var(--space-2);
}

/* ---- leaving: hold, then fold (see onDoneClick) ---- */
/* the hold: the lane lights up green and the tick pops, the title is struck
   through as it will be in the Done list — the row itself does not move yet */
.task.leaving .done-lane {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}
.task.leaving .done-lane svg {
  opacity: 1;
  animation: tick-pop 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.task.leaving .task-title {
  text-decoration: line-through;
  color: var(--text-muted);
}
/* the fold: height, border and opacity go to nothing, and the negative margin
   eats the list gap so the next row slides up flush. Last in the file on
   purpose — running / hover border colours share this specificity. */
.task.folding {
  --row-h: 0px;
  opacity: 0;
  border-color: transparent;
  margin-bottom: calc(-1 * var(--space-2) - 2px); /* the gap, plus the two borders */
  pointer-events: none;
}
@keyframes tick-pop {
  0% {
    transform: scale(0.6);
  }
  60% {
    transform: scale(1.25);
  }
  100% {
    transform: scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .task.leaving .done-lane svg {
    animation: none;
  }
}
</style>
