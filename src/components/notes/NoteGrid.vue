<script setup lang="ts">
import type { Note } from '@/domain/notes'
import NoteCard from './NoteCard.vue'

// The notes as a grid of cards: one column on a phone, more as the width allows.
defineProps<{ notes: Note[]; contextOf: (note: Note) => string }>()
</script>

<template>
  <ul class="grid" data-test="notes-grid">
    <li v-for="note in notes" :key="note.id" class="cell">
      <NoteCard :note="note" :context="contextOf(note)" />
    </li>
  </ul>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.cell {
  min-width: 0;
}
</style>
