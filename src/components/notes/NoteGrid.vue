<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { Note } from '@/domain/notes'
import { useGrowingCount } from '@/composables/useGrowingCount'
import { openedNote } from '@/router/viewTransition'
import NoteCard from './NoteCard.vue'

// The notes as a grid of cards: two columns on a phone and in the side panel,
// more as the width allows. When some notes are pinned and some are not, the
// pinned ones form a group of their own above the others, each group named.
// The notes come in pinned first (`listNotes`); the order within each group
// is kept. A long list is drawn in batches, as it is scrolled.
const props = defineProps<{ notes: Note[]; contextOf: (note: Note) => string }>()

const end = ref<HTMLElement | null>(null)
const batches = useGrowingCount(end, () => props.notes.length)
// the note just come back from is drawn too: its title moves into its card
const openedAt = props.notes.findIndex((n) => n.id === openedNote.value)
const drawn = computed(() => props.notes.slice(0, Math.max(batches.value, openedAt + 1)))

const pinnedId = useId()
const othersId = useId()
const groups = computed(() => {
  const pinned = drawn.value.filter((n) => n.pinned)
  const others = drawn.value.filter((n) => !n.pinned)
  // named by all the notes, drawn yet or not: no heading comes in while scrolling
  if (props.notes.every((n) => n.pinned === props.notes[0].pinned)) {
    return [{ key: 'all', label: null, labelId: undefined, notes: drawn.value }]
  }
  return [
    { key: 'pinned', label: 'notes.pinnedGroup', labelId: pinnedId, notes: pinned },
    { key: 'others', label: 'notes.othersGroup', labelId: othersId, notes: others },
  ].filter((group) => group.notes.length > 0)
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
    <div ref="end" aria-hidden="true" />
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
