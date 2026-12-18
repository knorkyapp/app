<script setup lang="ts">
import { computed, useId } from 'vue'
import { useRoute } from 'vue-router'
import { Lock } from '@lucide/vue'
import type { Note } from '@/domain/notes'
import { useSettingsStore } from '@/stores/settings'
import { notePreview } from '@/notes/preview'
import { noteRoute } from '@/notes/noteRoute'

// One note in the grid: its title, date, place and for a normal note the first
// lines of its text. The whole card is one link to the note. An encrypted note
// shows a lock and never its body; a note of a type this app does not know
// says the app must be updated. An open side panel stays open.
const props = defineProps<{ note: Note; context: string }>()
const settings = useSettingsStore()
const route = useRoute()
const to = computed(() => noteRoute(props.note.id, route.query.panel))
// the link is named by the title; the rest of the card describes it
const titleId = useId()
const restId = useId()

const date = computed(() =>
  new Date(`${props.note.noteDate}T00:00:00`).toLocaleDateString(settings.locale, {
    dateStyle: 'medium',
  }),
)
const lines = computed(() => (props.note.type === 'normal' ? notePreview(props.note.body) : []))
</script>

<template>
  <RouterLink
    :to="to"
    class="card"
    :aria-labelledby="titleId"
    :aria-describedby="restId"
    data-test="note-card"
  >
    <span :id="titleId" class="title" data-test="note-card-title">
      {{ note.title || $t('notes.untitled') }}
    </span>
    <span :id="restId" class="rest">
      <span class="meta">
        <time :datetime="note.noteDate">{{ date }}</time>
        <span v-if="context" class="context" data-test="note-card-context">{{ context }}</span>
      </span>
      <span v-if="note.conflictOf" class="badge" data-test="note-card-conflict">
        {{ $t('notes.conflict') }}
      </span>
      <span v-if="note.type === 'encrypted'" class="lock" data-test="note-card-lock">
        <Lock :size="14" aria-hidden="true" />{{ $t('notes.type.encrypted') }}
      </span>
      <span v-else-if="note.type !== 'normal'" class="unknown">{{ $t('notes.updateApp') }}</span>
      <span v-else-if="lines.length" class="preview" data-test="note-card-preview">
        <span v-for="(line, i) in lines" :key="i" class="line">{{ line }}</span>
      </span>
    </span>
  </RouterLink>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  height: 100%;
  min-width: 0;
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text);
  text-decoration: none;
}
.card:hover {
  border-color: var(--primary);
}
.card:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.rest {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.title {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  font-size: 0.8rem;
  color: var(--text-muted);
}
.context {
  overflow-wrap: anywhere;
}
.badge,
.lock,
.unknown {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 4px;
  font-size: 0.78rem;
  color: var(--text-muted);
}
.badge {
  padding: 1px var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.preview {
  display: flex;
  flex-direction: column;
  font-size: 0.85rem;
  color: var(--text-muted);
}
.line {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
