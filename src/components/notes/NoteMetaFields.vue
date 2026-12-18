<script setup lang="ts">
import { nextTick, toRef, useTemplateRef, watch } from 'vue'
import { NOTE_TITLE_MAX, type Note } from '@/domain/notes'
import type { Client, Project } from '@/domain/types'
import { useNoteMeta } from '@/composables/useNoteMeta'

// A note's title, day and place. They are not encrypted, so they can be
// changed here also while the note is locked. The title saves on blur and on
// Enter, the others when they are chosen.
const props = defineProps<{ note: Note; clients: Client[]; projects: Project[] }>()
const meta = useNoteMeta(toRef(props, 'note'), {
  clients: toRef(props, 'clients'),
  projects: toRef(props, 'projects'),
})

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
  return (event.target as HTMLInputElement | HTMLSelectElement).value
}
</script>

<template>
  <div class="meta stack">
    <label class="field">
      <span class="lbl">{{ $t('notes.noteTitle') }}</span>
      <input
        v-model="meta.title.value"
        type="text"
        name="note-title"
        autocomplete="off"
        class="title"
        :maxlength="NOTE_TITLE_MAX"
        :placeholder="$t('notes.untitled')"
        data-test="note-title"
        @focus="meta.focusTitle()"
        @blur="meta.saveTitle()"
        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
      />
    </label>
    <div ref="row" class="row" @focusin="rememberFocus" @focusout="forgetFocus">
      <label class="field">
        <span class="lbl">{{ $t('notes.noteDate') }}</span>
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
      <label class="field">
        <span class="lbl">{{ $t('notes.client') }}</span>
        <select
          :key="`client-${meta.refused.value}`"
          :value="note.clientId ?? ''"
          name="note-client"
          autocomplete="off"
          data-test="note-client"
          @change="
            meta.savePlace({
              clientId: inputValue($event),
              projectId: inputValue($event) ? '' : (note.projectId ?? ''),
            })
          "
        >
          <option value="">{{ $t('notes.noClient') }}</option>
          <option v-for="c in clients" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </label>
      <label class="field">
        <span class="lbl">{{ $t('notes.project') }}</span>
        <select
          :key="`project-${meta.refused.value}`"
          :value="note.projectId ?? ''"
          name="note-project"
          autocomplete="off"
          data-test="note-project"
          @change="
            meta.savePlace({
              projectId: inputValue($event),
              clientId: inputValue($event) ? '' : (note.clientId ?? ''),
            })
          "
        >
          <option value="">{{ $t('notes.noProject') }}</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
    </div>
    <p v-if="meta.failed.value" class="error" role="alert" data-test="note-meta-error">
      {{ $t('notes.actionFailed') }}
    </p>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.field input,
.field select {
  width: 100%;
}
.title {
  font-size: 1.15rem;
  font-weight: 600;
}
.row .field {
  flex: 1 1 140px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
</style>
