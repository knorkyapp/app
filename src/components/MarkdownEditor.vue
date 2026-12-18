<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Bold,
  Code,
  Italic,
  Link,
  List,
  ListOrdered,
  ListPlus,
  ListTodo,
  Quote,
  type LucideIcon,
} from '@lucide/vue'
import MarkdownView from '@/components/MarkdownView.vue'
import { autoGrow, vFocusEnd } from '@/utils/textarea'
import { ariaKeyShortcut, formatBindingText } from '@/keymap/format'
import { isMacPlatform } from '@/keymap/stroke'
import { useCaretLine } from '@/composables/useCaretLine'
import { lineAsTask } from '@/notes/noteLine'
import {
  BULLET,
  NUMBER,
  QUOTE,
  TASK,
  continueList,
  insertLink,
  toggleLinePrefix,
  toggleWrap,
  type LinePrefix,
  type MdSelection,
} from '@/utils/markdownEdit'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * A markdown field that reads as its result.
 *
 * At rest it is the rendered text — the same MarkdownView issue descriptions
 * use — so a description looks like a description rather than like a form
 * waiting to be filled in. Clicking it swaps in the source with a toolbar; blur
 * puts the rendered version back. That is the click-to-edit shape the task
 * title already uses, one level up in size.
 *
 * Deliberately not a WYSIWYG surface: what is stored is exactly what you typed,
 * which keeps notes searchable (memoryAdapter greps them), exportable, and
 * inside the allow-listed render path described in utils/markdown.ts.
 */

const value = defineModel<string>({ required: true })

const props = defineProps<{
  /** shown, muted, when there is nothing written yet */
  placeholder?: string
  /** names the editor for assistive tech; the visible label sits outside it */
  label?: string
  /** No spell checker, autocorrect or grammar tool: browsers may send the text to a server. */
  private?: boolean
  /**
   * Offers "To-do from this line" in the toolbar (and as Ctrl+Shift+Enter): the
   * line the caret is in, as a title. Only that line is handed on.
   */
  todoFromLine?: boolean
}>()

// `todo`: the title of a to-do made from the caret's line
const emit = defineEmits<{ save: []; todo: [title: string] }>()

const { t } = useI18n()
// The to-do key: Ctrl+Shift+Enter, and on a Mac ⌘⇧Enter (either key works).
const isMac = isMacPlatform()
const todoKeys = isMac ? formatBindingText('mod-shift-enter', true) : t('notes.todoFromLineKeys')
const todoAria = ariaKeyShortcut('mod-shift-enter', isMac) ?? undefined

const editing = ref(false)
const area = ref<HTMLTextAreaElement | null>(null)
const { line: caretLine, track } = useCaretLine(area, () => value.value)
/** what the text was when this edit began, so Escape can put it back */
const original = ref('')

function beginEdit() {
  original.value = value.value
  editing.value = true
}

/** Links in the rendered view open outside the app; they are not a way in. */
function onViewClick(event: MouseEvent) {
  if ((event.target as HTMLElement | null)?.closest('a')) return
  beginEdit()
}

function commit() {
  if (!editing.value) return
  editing.value = false
  if (value.value !== original.value) emit('save')
}

function cancel() {
  value.value = original.value
  editing.value = false
}

/** The caret before the browser's edit, for the case that the edit is refused. */
let caret: [number, number] | null = null
function onBeforeInput(event: Event) {
  const el = event.target as HTMLTextAreaElement
  caret = [el.selectionStart, el.selectionEnd]
}

async function onInput(event: Event) {
  const el = event.target as HTMLTextAreaElement
  // used once: an input without a `beforeinput` before it (some IMEs) keeps the browser's caret
  const before = caret
  caret = null
  value.value = el.value
  autoGrow(el)
  track()
  // An owner that refuses the text keeps its own: show that, not what was typed.
  await nextTick()
  if (area.value === el && el.value !== value.value) {
    const own: [number, number] = [el.selectionStart, el.selectionEnd]
    el.value = value.value
    const [start, end] = before ?? own
    el.setSelectionRange(Math.min(start, el.value.length), Math.min(end, el.value.length))
    autoGrow(el)
    track()
  }
}

/** The live selection, in the shape the commands in utils/markdownEdit take. */
function selection(): MdSelection | null {
  const el = area.value
  return el ? { text: el.value, start: el.selectionStart, end: el.selectionEnd } : null
}

/**
 * Write a command's result back. The text goes through the model, so the caret
 * can only be restored once Vue has re-rendered the textarea with it.
 */
async function apply(next: MdSelection) {
  value.value = next.text
  await nextTick()
  const el = area.value
  if (!el) return
  el.focus()
  el.setSelectionRange(next.start, next.end)
  autoGrow(el)
  track()
}

/** The to-do of the caret's line, read from the live textarea; nothing for an empty line. */
function todoFromCaret() {
  const sel = selection()
  const title = sel ? lineAsTask(sel.text, sel.start) : ''
  if (title) emit('todo', title)
}

/** Run a command over the live selection. */
function edit(command: (sel: MdSelection) => MdSelection | null) {
  const sel = selection()
  if (!sel) return
  const next = command(sel)
  if (next) void apply(next)
}

interface Tool {
  key: string
  icon: LucideIcon
  title: string
  run: () => void
}

const wrap = (marker: string) => () => edit((sel) => toggleWrap(sel, marker))
const prefix = (linePrefix: LinePrefix) => () => edit((sel) => toggleLinePrefix(sel, linePrefix))

const tools = computed<Tool[]>(() => [
  { key: 'bold', icon: Bold, title: t('markdown.bold'), run: wrap('**') },
  { key: 'italic', icon: Italic, title: t('markdown.italic'), run: wrap('*') },
  { key: 'code', icon: Code, title: t('markdown.code'), run: wrap('`') },
  { key: 'link', icon: Link, title: t('markdown.link'), run: () => edit(insertLink) },
  { key: 'bullet', icon: List, title: t('markdown.bulletList'), run: prefix(BULLET) },
  { key: 'number', icon: ListOrdered, title: t('markdown.numberedList'), run: prefix(NUMBER) },
  { key: 'task', icon: ListTodo, title: t('markdown.checklist'), run: prefix(TASK) },
  { key: 'quote', icon: Quote, title: t('markdown.quote'), run: prefix(QUOTE) },
])

/** The shortcuts the same toolbar buttons carry, by key. */
const SHORTCUTS: Record<string, string> = { b: 'bold', i: 'italic', e: 'code', k: 'link' }

function onKeydown(event: KeyboardEvent) {
  const modified = event.ctrlKey || event.metaKey

  if (event.key === 'Escape') {
    // the edit's, not the dialog's or drawer's around the editor
    event.preventDefault()
    event.stopPropagation()
    cancel()
    return
  }
  if (event.key === 'Enter') {
    // Ctrl+Enter finishes, plain Enter keeps a list going
    if (modified) {
      event.preventDefault()
      if (event.shiftKey && props.todoFromLine) todoFromCaret()
      else commit()
      return
    }
    // outside a list continueList returns null and the browser's own newline is
    // exactly right, so the decision has to be made before this handler returns
    const sel = selection()
    const next = sel && continueList(sel)
    if (!next) return
    event.preventDefault()
    void apply(next)
    return
  }
  if (!modified || event.altKey) return

  const tool = tools.value.find((candidate) => candidate.key === SHORTCUTS[event.key.toLowerCase()])
  if (!tool) return
  event.preventDefault()
  tool.run()
}
</script>

<template>
  <div class="md-editor">
    <!-- The toolbar sits inside the box, under the text: the box keeps the
         size it had at rest, so clicking into it moves nothing below. -->
    <div v-if="editing" class="md-box">
      <textarea
        ref="area"
        v-focus-end
        class="md-input"
        rows="1"
        data-test="md-input"
        :value="value"
        :aria-label="props.label"
        :placeholder="props.placeholder"
        :spellcheck="props.private ? 'false' : undefined"
        :autocorrect="props.private ? 'off' : undefined"
        :autocapitalize="props.private ? 'off' : undefined"
        :data-gramm="props.private ? 'false' : undefined"
        @beforeinput="onBeforeInput"
        @input="onInput"
        @keydown="onKeydown"
        @keyup="track"
        @mouseup="track"
        @focus="track"
        @blur="commit"
      ></textarea>
      <div class="md-toolbar" data-test="md-toolbar">
        <BaseButton
          v-for="tool in tools"
          :key="tool.key"
          variant="plain"
          class="md-tool"
          :title="tool.title"
          :aria-label="tool.title"
          :data-test="`md-tool-${tool.key}`"
          @mousedown.prevent
          @click="tool.run()"
        >
          <component :is="tool.icon" :size="15" />
        </BaseButton>
        <BaseButton
          v-if="todoFromLine"
          variant="plain"
          class="md-tool md-todo"
          :disabled="caretLine === ''"
          :title="t('notes.todoFromLineHint', { keys: todoKeys })"
          :aria-keyshortcuts="todoAria"
          data-test="md-tool-todo"
          @mousedown.prevent
          @click="todoFromCaret()"
        >
          <ListPlus :size="15" aria-hidden="true" />{{ t('notes.todoFromLine') }}
        </BaseButton>
      </div>
    </div>

    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- focusable (tabindex 0) and Enter or Space start editing; the click is the mouse route -->
    <div
      v-else-if="value.trim()"
      class="md-rest"
      data-test="md-view"
      :title="t('markdown.clickToEdit')"
      tabindex="0"
      @click="onViewClick"
      @keydown.enter.prevent="beginEdit"
      @keydown.space.prevent="beginEdit"
    >
      <MarkdownView :source="value" />
    </div>

    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- focusable (tabindex 0) and Enter or Space start editing; the click is the mouse route -->
    <div
      v-else
      class="md-rest md-empty"
      data-test="md-empty"
      :title="t('markdown.clickToEdit')"
      tabindex="0"
      @click="beginEdit"
      @keydown.enter.prevent="beginEdit"
      @keydown.space.prevent="beginEdit"
    >
      {{ props.placeholder }}
    </div>
  </div>
</template>

<style scoped>
.md-editor {
  --md-toolbar-h: 33px; /* a 28px tool, 2px above and below, its 1px rule */
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
/* Same box model and fill as the editor below it, so clicking does not shift
   or recolour the page. The recessed fill (the history list's) sets the text
   apart from the card it sits on. */
.md-rest {
  min-height: 5.5rem;
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  cursor: text;
  overflow-wrap: anywhere;
}
.md-rest:hover {
  border-color: color-mix(in srgb, var(--text-muted) 40%, var(--border));
}
.md-rest:focus-visible {
  outline: 2px solid var(--primary-soft);
  border-color: var(--primary);
}
.md-empty {
  color: var(--text-muted);
}
/* The editing box: the rest view's box with the focus colour. It holds the
   textarea and, under it, the toolbar. */
.md-box {
  display: flex;
  flex-direction: column;
  min-height: 5.5rem;
  border: 1px solid var(--primary);
  border-radius: var(--radius-sm);
  outline: 2px solid var(--primary-soft);
  background: var(--bg);
}
/* textarea is not covered by the base input rule in tokens.css; the box
   above draws its border and ring */
.md-input {
  display: block;
  width: 100%;
  /* the rest view's height, less the box's border and the toolbar's row.
     rows="1" keeps the browser's two-row default from beating it when
     autoGrow measures the text. */
  min-height: calc(5.5rem - 2px - var(--md-toolbar-h));
  font: inherit;
  padding: var(--space-2);
  border: 0;
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
  background: transparent;
  color: var(--text);
  resize: vertical;
  overflow-wrap: anywhere;
}
.md-input:focus {
  outline: none;
}
.md-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  min-height: var(--md-toolbar-h);
  padding: 2px var(--space-1);
  border-top: 1px solid var(--border);
}
/* flat icon buttons: the base button style is a filled primary, which would put
   eight of them above a field nobody came here to look at */
.md-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.md-todo {
  width: auto;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  font-size: 0.8rem;
}
.md-todo:disabled {
  opacity: 0.45;
  cursor: default;
}
.md-tool:hover {
  background: var(--surface-hover);
  color: var(--text);
  filter: none;
}
.md-tool:active {
  transform: scale(0.92);
}
</style>
