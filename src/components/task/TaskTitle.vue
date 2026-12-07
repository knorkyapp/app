<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Pencil, Star, Sun } from '@lucide/vue'
import { fitEditor } from '@/utils/editorFit'
import { firstLine, isCommitEnter } from '@/utils/textarea'
import IssueBadge from '@/components/IssueBadge.vue'
import TaskDueBadge from '@/components/task/TaskDueBadge.vue'
import TaskNumber from '@/components/task/TaskNumber.vue'
import type { Tag, Task } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'
import BaseButton from '@/components/ui/BaseButton.vue'

// A task card's middle: the title, renamed in place, over the tag line.
const props = defineProps<{
  /** Only what the title shows: a guest's to-do (GuestTaskCard) has no more. */
  task: Pick<Task, 'title' | 'billable'> & Partial<Pick<Task, 'dueDate' | 'done'>>
  /** Every issue linked to the task, in the order linked: one badge each. */
  issues?: readonly TaskLink[]
  tags?: Tag[]
  /** Struck through: done, or on its way to done (TaskCard's hold). */
  struck: boolean
  /**
   * Whether the title can be renamed in place: from its pencil, or F2 (the
   * card sets `editing`). Off on a phone, which has no hover for the pencil;
   * a tap there opens the task's info panel, which renames it instead.
   */
  renamable: boolean
  /**
   * Where the task comes from, for a list that mixes projects (My Day): its
   * project, and why it is offered. First on the line under the title.
   */
  context?: string
  /** The task's number in its project (#12), first under the title; none until the server gives one. */
  number?: number | null
  /** Shows the star in the pill under the title (a timed task's; a to-do's is its lane). */
  starred?: boolean
  /** Shows the sun in the pill under the title: the task is on today's My Day. */
  onMyDay?: boolean
}>()
const emit = defineEmits<{
  rename: [title: string]
  /** Extra height the card takes on so the whole title fits while edited. */
  grow: [px: number]
}>()
/** Anything for the line under the title: a number, a due date, non-billable, issues, tags. */
const hasMeta = computed(
  () =>
    props.number != null ||
    !!props.starred ||
    !!props.onMyDay ||
    !!props.context ||
    !!props.task.dueDate ||
    !props.task.billable ||
    (props.issues?.length ?? 0) > 0 ||
    (props.tags?.length ?? 0) > 0,
)

/** Renaming, from the pencil or F2 (TaskCard); the card does not drag meanwhile. */
const editing = defineModel<boolean>('editing', { default: false })

const editTitle = ref('')
const editEl = ref<HTMLTextAreaElement | null>(null)
const pencil = ref<InstanceType<typeof BaseButton> | null>(null)
// sync: the draft is in place before the editor renders with it
watch(
  editing,
  (on) => {
    if (on) editTitle.value = props.task.title
  },
  { flush: 'sync' },
)

/** Past this the editor scrolls: a rename shouldn't be able to eat the list. */
const MAX_LINES = 6

/**
 * The row is a fixed height everywhere else — but a title too long for one
 * line can't be edited in a box that hides most of it, so the editor wraps and
 * the card lends it the height, animated (see `--grow` in TaskCard).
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
  emit('grow', fit.grow)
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

function beginEdit() {
  if (props.renamable) editing.value = true
}
async function endEdit() {
  editing.value = false
  emit('grow', 0) // animates the row back down to a single line
  // the editor took the focus with it: give it back to the pencil, so a
  // keyboard user (F2, Enter) stays on this card
  await nextTick()
  if (document.activeElement === document.body) pencil.value?.focus()
}
function saveEdit() {
  if (!editing.value) return
  const title = editTitle.value.trim()
  void endEdit()
  if (title === '' || title === props.task.title) return
  emit('rename', title)
}
// Enter saves; Shift+Enter breaks the line and the editor grows with it
function onEditKeydown(e: KeyboardEvent) {
  if (!isCommitEnter(e)) return
  e.preventDefault()
  saveEdit()
}
</script>

<template>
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
      @keyup.escape="endEdit()"
      @blur="saveEdit"
    />
    <!-- A click on the title opens the task like the rest of the card does;
         renaming is the pencil's (or F2's), one target with one meaning. The
         tooltip carries the full title: in a list that truncates, reading the
         whole name is what the pointer is for. A multi-line title shows its
         first line — the row has room for one. -->
    <div v-else class="title-row">
      <span class="task-title" :class="{ struck }" data-test="task-title" :title="task.title">{{
        firstLine(task.title)
      }}</span>
      <BaseButton
        v-if="renamable"
        ref="pencil"
        variant="ghost"
        size="sm"
        icon
        class="rename"
        data-test="rename-task"
        :title="$t('tasks.renameTask')"
        :aria-label="$t('tasks.renameTask')"
        @click="beginEdit"
      >
        <Pencil :size="13" />
      </BaseButton>
    </div>

    <!-- Only with something in it: the card's height is fixed either way, so a
         card without it centres its title instead of leaving an empty line. -->
    <div v-if="hasMeta" class="task-meta" data-test="task-meta">
      <!-- first: the number, the task's short name; then the marks, which a
           glance looks for and a phone shows here only -->
      <TaskNumber v-if="number != null" :n="number" />
      <span v-if="starred || onMyDay" class="chip marks" data-test="task-marks">
        <Star
          v-if="starred"
          :size="11"
          fill="currentColor"
          role="img"
          :aria-label="$t('myDay.important')"
        />
        <Sun
          v-if="onMyDay"
          :size="11"
          fill="currentColor"
          role="img"
          :aria-label="$t('myDay.onMyDay')"
        />
      </span>
      <span v-if="context" class="context" data-test="task-context" :title="context">{{
        context
      }}</span>
      <TaskDueBadge v-if="task.dueDate" :day="task.dueDate" :done="!!task.done" />
      <span v-if="!task.billable" class="chip">{{ $t('tasks.nonBillable') }}</span>
      <IssueBadge v-for="link in issues ?? []" :key="link.id" :link="link" />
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
</template>

<style scoped>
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
  padding: 2px 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  user-select: none;
}
.title-row {
  display: flex;
  align-items: center;
  min-width: 0;
}
.title-row .task-title {
  flex: 0 1 auto;
  min-width: 0;
}
/* Right after the name it renames, shown while the card is hovered or holds
   the focus (TaskCard owns that rule: the card's state is its own). Hidden by
   opacity, not removed, so the row never shifts and Tab still reaches it. */
.rename {
  opacity: 0;
}
.task-title.struck {
  text-decoration: line-through;
  color: var(--text-muted);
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

/* ---- meta line: issue badges, tags, non-billable ---- */
/* A fixed height, and overflow clipped rather than wrapped: a second tag line
   would not fit the card's fixed height. */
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
/* the only item that may shrink: a long project name ends in "…" before it
   pushes the due date out of view */
.task-meta > .context {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.7rem;
  color: var(--text-muted);
}
/* the global .chip is sized for a form control; on this line it has 16px to
   live in, so it trades padding for the room. line-height is exactly the
   content box (16px less the two borders), so the font's half-leading does the
   centring; with line-height:1 the compositor rounds a fraction and tips the
   text off centre. */
.task-meta .chip {
  height: 16px;
  padding: 0 5px;
  font-size: 0.68rem;
  line-height: 14px;
}
/* the star and the sun of a marked task, in the primary colour */
.task-meta .marks {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 4px;
  color: var(--primary);
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
}
/* A tag carries its own colour, so it is a soft wash of it rather than an
   outlined pill — that wash is the only thing telling two tags apart at this
   size. The border stays, but transparent, so the chip keeps the height of
   its outlined neighbours.
   Block, not the global chip's inline-flex: a flex box clips its text without
   the ellipsis, cutting a long name mid-letter. The cap counts the padding and
   borders (border-box) on top of ten characters of the monospace font, so a
   name of up to ten fits whole and only a longer one ends in "…". */
.task-meta .tag-chip {
  display: block;
  max-width: calc(10ch + 12px); /* a long tag name may not push the issue badges out of view */
  overflow: hidden;
  text-overflow: ellipsis;
  border-color: transparent;
  background: color-mix(in srgb, var(--tc) 22%, transparent);
  /* pulled this far toward the text colour, every preset keeps 4.5:1 on its tint */
  color: color-mix(in srgb, var(--tc) 45%, var(--text));
  font-weight: 500;
}
@media (prefers-reduced-motion: reduce) {
  .title-edit {
    transition-duration: 0.01ms;
  }
}
</style>
