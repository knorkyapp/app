<script setup lang="ts">
import { computed, useId } from 'vue'
import { useRoute } from 'vue-router'
import { Lock } from '@lucide/vue'
import type { Note } from '@/domain/notes'
import { notePreview } from '@/notes/preview'
import { noteRoute } from '@/notes/noteRoute'
import { openedNote } from '@/router/viewTransition'
import { noteTint } from '@/notes/noteTint'
import NotePinButton from './NotePinButton.vue'

// One note in the grid: its title, place and for a normal note the first
// lines of its text. The whole card is one link to the note. An encrypted note
// shows a lock and never its body; a note of a type this app does not know
// says the app must be updated. An open side panel stays open. The card has
// the note's colour; its pin sits over the link's corner, a button of its own
// (shown while the note is pinned, and on hover or focus where there is a
// mouse; on a touch screen a note is pinned from its page).
const props = defineProps<{ note: Note; context: string }>()
const route = useRoute()
const to = computed(() => noteRoute(props.note.id, route.query.panel))
// the link is named by the title; the rest of the card describes it
const titleId = useId()
const restId = useId()
// the title of the note last opened moves into, and back from, its page
const hero = computed(() => openedNote.value === props.note.id && !route.query.panel)
const tint = computed(() => noteTint(props.note))
const lines = computed(() => (props.note.type === 'normal' ? notePreview(props.note.body) : []))
</script>

<template>
  <div class="box" :class="{ tinted: tint['--note-bg'] }" :style="tint">
    <RouterLink
      :to="to"
      class="card"
      :aria-labelledby="titleId"
      :aria-describedby="restId"
      data-test="note-card"
      @click="openedNote = note.id"
    >
      <span :id="titleId" class="title" :class="{ hero }" data-test="note-card-title">
        {{ note.title || $t('notes.untitled') }}
      </span>
      <span :id="restId" class="rest">
        <span v-if="context" class="context" data-test="note-card-context">{{ context }}</span>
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
    <NotePinButton :note="note" class="pin" :class="{ shown: note.pinned }" />
  </div>
</template>

<style scoped>
.box {
  position: relative;
  height: 100%;
}
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  height: 100%;
  min-height: 7rem;
  min-width: 0;
  padding: var(--space-3);
  background: var(--note-bg, var(--surface));
  border: 1px solid var(--note-edge, var(--border));
  border-radius: var(--radius-sm);
  color: var(--text);
  text-decoration: none;
}
.card:hover {
  border-color: var(--primary);
}
/* the grey text darker on a colour (see noteTint) */
.tinted .card {
  --text-muted: var(--note-muted);
}
/* room for the pin beside the title */
.title {
  padding-right: 28px;
}
.pin {
  position: absolute;
  top: 4px;
  right: 4px;
}
@media (hover: hover) {
  .box:not(:hover, :focus-within) .pin:not(.shown) {
    opacity: 0;
  }
}
@media (hover: none) {
  .pin:not(.shown) {
    display: none;
  }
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
  min-width: 0;
  overflow-wrap: anywhere;
}
.hero {
  view-transition-name: note-title;
}
.context {
  font-size: 0.8rem;
  color: var(--text-muted);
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
  font-size: 0.85rem;
  color: var(--text-muted);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  line-clamp: 4;
  overflow: hidden;
  overflow-wrap: anywhere;
}
/* each line of the text on a line of its own, cut after four in all */
.line {
  display: block;
}
</style>
