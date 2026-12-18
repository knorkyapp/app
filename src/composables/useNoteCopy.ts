import { computed, ref, watch, type Ref } from 'vue'
import type { Note } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'

/**
 * The notes a note is linked to: the one it is a second version of (while that
 * is live), and after a change from another device the copy of this device's
 * text. A copy's id is `<note id>:conflict:<body rev>` (docs/sync.md, rule 10),
 * named after the first revision this device sent; later saves continue the
 * same copy, so it is found by what it is a copy of and the revision this
 * device saved last, not by its id.
 */
export function useNoteCopy(
  note: Ref<Note | null>,
  session: {
    changedElsewhere: Readonly<Ref<boolean>>
    saving: Ref<boolean>
    lastRev: () => string | null
  },
) {
  const notes = useNotesStore()
  const rev = ref<string | null>(null)

  // The revision is stored when a save ends, and the store's list changes then.
  watch(
    [() => session.changedElsewhere.value, () => session.saving.value, () => notes.items],
    () => {
      rev.value = session.changedElsewhere.value ? session.lastRev() : null
    },
    { immediate: true },
  )

  const original = computed(() =>
    note.value?.conflictOf
      ? (notes.items.find((n) => n.id === note.value?.conflictOf) ?? null)
      : null,
  )
  const copy = computed(() => {
    const id = note.value?.id
    if (!id || rev.value === null) return null
    return notes.items.find((n) => n.conflictOf === id && n.bodyRev === rev.value) ?? null
  })

  return { original, copy }
}
