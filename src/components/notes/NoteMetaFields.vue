<script setup lang="ts">
import { computed, nextTick, toRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarDays, Lock } from '@lucide/vue'
import { NOTE_TITLE_MAX, type Note } from '@/domain/notes'
import type { Client, Project } from '@/domain/types'
import { useNoteMeta } from '@/composables/useNoteMeta'
import SelectPill, { type PillOption } from '@/components/SelectPill.vue'
import { openedNote } from '@/router/viewTransition'

// A note's title, as the page's heading, and under it its day and place as
// small pills: the place with the select boxes of the new-task dialog. They
// are not encrypted, so they can be changed here also while the note is
// locked. The title saves on blur and on Enter, the others when chosen.
const props = defineProps<{ note: Note; clients: Client[]; projects: Project[] }>()
const meta = useNoteMeta(toRef(props, 'note'), {
  clients: toRef(props, 'clients'),
  projects: toRef(props, 'projects'),
})

// The title moves between this heading and the note's card (src/router/
// viewTransition.ts): going back, the card of this note is the one it lands in.
watch(
  () => props.note.id,
  (id) => (openedNote.value = id),
  { immediate: true },
)

// A refused change remounts the day and place fields (they show what is
// stored again); the focus goes back to the one that had it.
const row = useTemplateRef<HTMLElement>('row')
let focused = ''
watch(meta.refused, async () => {
  await nextTick()
  if (focused && (!document.activeElement || document.activeElement === document.body)) {
    row.value?.querySelector<HTMLElement>(`[data-test="${focused}"]`)?.focus()
  }
})

function rememberFocus(event: FocusEvent): void {
  focused = (event.target as HTMLElement).dataset.test ?? ''
}

// Focus that moved on to another element is not to be given back. A field
// that was removed while it had focus (a refused change) leaves no target.
function forgetFocus(event: FocusEvent): void {
  if (event.relatedTarget) focused = ''
}

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement).value
}

const { t } = useI18n()
const clientOptions = computed<PillOption[]>(() => [
  { id: '', label: t('notes.noClient') },
  ...props.clients.map((c) => ({ id: c.id, label: c.name, color: c.color })),
])
const projectOptions = computed<PillOption[]>(() => [
  { id: '', label: t('notes.noProject') },
  ...props.projects.map((p) => ({ id: p.id, label: p.name, color: p.color })),
])

// One place at a time: picking a client clears the project, and the other way.
function pickClient(id: string): void {
  meta.savePlace({ clientId: id, projectId: id ? '' : (props.note.projectId ?? '') })
}
function pickProject(id: string): void {
  meta.savePlace({ projectId: id, clientId: id ? '' : (props.note.clientId ?? '') })
}
</script>

<template>
  <div class="meta">
    <label class="title-field">
      <span class="sr-only">{{ $t('notes.noteTitle') }}</span>
      <!-- a field that wraps: a long title shows whole, also on a phone -->
      <textarea
        v-model="meta.title.value"
        rows="1"
        name="note-title"
        autocomplete="off"
        class="title"
        :maxlength="NOTE_TITLE_MAX"
        :placeholder="$t('notes.untitled')"
        data-test="note-title"
        @focus="meta.focusTitle()"
        @blur="meta.saveTitle()"
        @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
      />
    </label>
    <div ref="row" class="chips" @focusin="rememberFocus" @focusout="forgetFocus">
      <label class="date">
        <CalendarDays :size="14" aria-hidden="true" />
        <span class="sr-only">{{ $t('notes.noteDate') }}</span>
        <input
          :key="`date-${meta.refused.value}`"
          :value="note.noteDate"
          type="date"
          name="note-date"
          autocomplete="off"
          required
          data-test="note-date"
          @change="meta.saveDate(inputValue($event))"
        />
      </label>
      <SelectPill
        :key="`client-${meta.refused.value}`"
        :model-value="note.clientId ?? ''"
        :options="clientOptions"
        :label="$t('notes.client')"
        testid="note-client"
        @update:model-value="pickClient"
      />
      <SelectPill
        :key="`project-${meta.refused.value}`"
        :model-value="note.projectId ?? ''"
        :options="projectOptions"
        :label="$t('notes.project')"
        testid="note-project"
        @update:model-value="pickProject"
      />
      <span v-if="note.type === 'encrypted'" class="badge" data-test="note-encrypted-badge">
        <Lock :size="12" aria-hidden="true" />
        {{ $t('notes.type.encrypted') }}
      </span>
    </div>
    <p v-if="meta.failed.value" class="error" role="alert" data-test="note-meta-error">
      {{ $t('notes.actionFailed') }}
    </p>
  </div>
</template>

<style scoped>
.title-field {
  view-transition-name: note-title;
}
.meta {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* The title is the page's heading: no box until it is pointed at or edited. */
.title {
  display: block;
  font-family: inherit;
  color: var(--text);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  padding: var(--space-1) var(--space-2);
  margin-left: calc(-1 * var(--space-2));
  width: calc(100% + 2 * var(--space-2));
  background: transparent;
  font-size: 1.75rem;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.01em;
  resize: none;
  overflow: hidden;
  field-sizing: content;
}
.title:hover {
  border-color: var(--border);
}
.title:focus {
  outline: 2px solid var(--primary-soft);
  border-color: var(--primary);
  background: var(--surface);
}
.title::placeholder {
  color: var(--text-muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
/* the day looks like the pills beside it */
.date {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding-left: var(--space-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
}
.date:focus-within {
  border-color: var(--primary);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.date input {
  min-height: 28px;
  padding: 0 var(--space-2) 0 0;
  border: none;
  background: transparent;
  font-size: 0.8rem;
  color: var(--text);
}
.date input:focus {
  outline: none;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-2);
  border-radius: 999px;
  background: var(--surface-hover);
  font-size: 0.75rem;
  color: var(--text-muted);
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
@media (max-width: 600px) {
  .title {
    font-size: 1.4rem;
  }
}
</style>
