<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { Task } from '@/domain/types'
import { useNotesStore } from '@/stores/notes'

// "From note: <title>", for a to-do made from a line of a note: a link to the
// note. Nothing while the note is not loaded, and nothing once it is gone: the
// task outlives its note. An encrypted note's title is readable, so it shows.
const props = defineProps<{ task: Task }>()
const notes = useNotesStore()

onMounted(() => {
  if (props.task.noteId && !notes.loaded) void notes.load()
})
const note = computed(() =>
  props.task.noteId ? (notes.items.find((n) => n.id === props.task.noteId) ?? null) : null,
)
</script>

<template>
  <p v-if="note" class="note-link" data-test="task-note-link">
    <RouterLink :to="`/notes/${note.id}`">
      {{ $t('notes.fromNote', { title: note.title || $t('notes.untitled') }) }}
    </RouterLink>
  </p>
</template>

<style scoped>
.note-link {
  margin: 0;
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
</style>
