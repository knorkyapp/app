<script setup lang="ts">
import type { Note } from '@/domain/notes'
import NoteCard from './NoteCard.vue'

// The notes as a grid of cards: two columns on a phone and in the side panel,
// more as the width allows.
defineProps<{ notes: Note[]; contextOf: (note: Note) => string }>()
</script>

<template>
  <div class="frame">
    <ul class="grid" data-test="notes-grid">
      <li v-for="note in notes" :key="note.id" class="cell">
        <NoteCard :note="note" :context="contextOf(note)" />
      </li>
    </ul>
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
