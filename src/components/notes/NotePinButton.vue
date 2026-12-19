<script setup lang="ts">
import { Pin } from '@lucide/vue'
import type { Note } from '@/domain/notes'
import { useNoteLooks } from '@/composables/useNoteLooks'
import BaseButton from '@/components/ui/BaseButton.vue'

// Pins a note to the top of every list of notes, or unpins it. Named after
// the note, as it sits on each card of a grid. The pin shows filled while
// the note is pinned.
defineProps<{ note: Note }>()
const { togglePin } = useNoteLooks()
</script>

<template>
  <BaseButton
    variant="ghost"
    size="sm"
    icon
    class="note-pin"
    :class="{ on: note.pinned }"
    :aria-pressed="note.pinned"
    :aria-label="
      $t(note.pinned ? 'notes.unpin' : 'notes.pin', { title: note.title || $t('notes.untitled') })
    "
    :title="$t(note.pinned ? 'notes.unpinNote' : 'notes.pinNote')"
    data-test="note-pin"
    @click="togglePin(note)"
  >
    <Pin :size="16" aria-hidden="true" />
  </BaseButton>
</template>

<style scoped>
.note-pin.on {
  color: var(--text);
}
.note-pin.on :deep(svg) {
  fill: currentColor;
}
</style>
