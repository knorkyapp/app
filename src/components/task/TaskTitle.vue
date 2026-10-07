<script setup lang="ts">
import { computed, ref } from 'vue'
import { fitEditor } from '@/utils/editorFit'
import { firstLine, isCommitEnter } from '@/utils/textarea'
import IssueBadge from '@/components/IssueBadge.vue'
import type { Tag, Task } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'

// A task card's middle: the title, renamed in place, over the tag line.
const props = defineProps<{
  task: Task
  issue?: TaskLink | null
  tags?: Tag[]
  /** Struck through: done, or on its way to done (TaskCard's hold). */
  struck: boolean
  /**
   * Whether a click renames in place. Off on a phone: a tap there opens the
   * task's info panel, which has a title editor of its own (TaskDetails).
   */
  renamable: boolean
}>()
const emit = defineEmits<{
  rename: [title: string]
  /** Extra height the card takes on so the whole title fits while edited. */
  grow: [px: number]
}>()
/** Anything for the line under the title: non-billable, an issue, tags. */
const hasMeta = computed(
  () => !props.task.billable || !!props.issue || (props.tags?.length ?? 0) > 0,
)

/** Renaming; the card does not drag meanwhile. */
const editing = defineModel<boolean>('editing', { default: false })

const editTitle = ref('')
const editEl = ref<HTMLTextAreaElement | null>(null)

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
  if (!props.renamable) return // the click goes on to the card, which opens the info panel
  editing.value = true
  editTitle.value = props.task.title
}
function endEdit() {
  editing.value = false
  emit('grow', 0) // animates the row back down to a single line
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
      @keyup.escape="endEdit"
      @blur="saveEdit"
    />
    <!-- The tooltip carries the full title rather than the rename hint: in a
         list that truncates, reading the whole name is what the pointer is for.
         Renaming stays discoverable through the text cursor and hover tint.
         A multi-line title shows its first line — the row has room for one. -->
    <span
      v-else
      class="task-title"
      :class="{ struck, renamable }"
      data-test="task-title"
      :title="task.title"
      @click="beginEdit"
      >{{ firstLine(task.title) }}</span
    >

    <!-- Only with something in it: the card's height is fixed either way, so a
         card without it centres its title instead of leaving an empty line. -->
    <div v-if="hasMeta" class="task-meta" data-test="task-meta">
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
.task-title.renamable {
  cursor: text;
}
.task-title.renamable:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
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

/* ---- meta line: issue badge, tags, non-billable ---- */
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
  max-width: calc(10ch + 12px); /* a long tag name may not push the issue badge out of view */
  overflow: hidden;
  text-overflow: ellipsis;
  border-color: transparent;
  background: color-mix(in srgb, var(--tc) 22%, transparent);
  color: color-mix(in srgb, var(--tc) 72%, var(--text));
  font-weight: 500;
}
@media (prefers-reduced-motion: reduce) {
  .title-edit {
    transition-duration: 0.01ms;
  }
}
</style>
