<script setup lang="ts">
import { computed, useId } from 'vue'
import type { Note } from '@/domain/notes'
import NoteCard from './NoteCard.vue'

// The notes as a grid of cards: two columns on a phone and in the side panel,
// more as the width allows. When some notes are pinned and some are not, the
// pinned ones form a group of their own above the others, each group named.
// The notes come in pinned first (`listNotes`); the order within each group
// is kept.
const props = defineProps<{ notes: Note[]; contextOf: (note: Note) => string }>()

const pinnedId = useId()
const othersId = useId()
const groups = computed(() => {
  const pinned = props.notes.filter((n) => n.pinned)
  const others = props.notes.filter((n) => !n.pinned)
  if (pinned.length === 0 || others.length === 0) {
    return [{ key: 'all', label: null, labelId: undefined, notes: props.notes }]
  }
  return [
    { key: 'pinned', label: 'notes.pinnedGroup', labelId: pinnedId, notes: pinned },
    { key: 'others', label: 'notes.othersGroup', labelId: othersId, notes: others },
  ]
})
</script>

<template>
  <div class="frame">
    <template v-for="group in groups" :key="group.key">
      <p
        v-if="group.label"
        :id="group.labelId"
        class="group-label"
        :data-test="`notes-group-${group.key}`"
      >
        {{ $t(group.label) }}
      </p>
      <ul class="grid" :aria-labelledby="group.labelId" data-test="notes-grid">
        <li v-for="note in group.notes" :key="note.id" class="cell">
          <NoteCard :note="note" :context="contextOf(note)" />
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
/* the columns follow the grid's own width, not the window's: the side panel
   is narrow on a wide screen */
.frame {
  container-type: inline-size;
}
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.grid + .group-label {
  margin-top: var(--space-4);
}
.group-label {
  margin: 0 0 var(--space-2);
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.cell {
  min-width: 0;
}
@container (min-width: 600px) {
  .grid {
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: var(--space-3);
  }
}
</style>
