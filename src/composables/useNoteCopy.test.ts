// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Note } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import { useNoteCopy } from './useNoteCopy'

function note(over: Partial<Note>): Note {
  return {
    id: 'n1',
    workspaceId: 'w',
    clientId: null,
    projectId: null,
    type: 'normal',
    title: 'T',
    body: '',
    bodyRev: 'r0',
    noteDate: '2026-12-17',
    conflictOf: null,
    pinned: false,
    color: null,
    createdAt: '',
    updatedAt: '',
    ...over,
  }
}

describe('the link to the copy a conflict made', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('stays after a second save to the copy, which names it after the first revision', async () => {
    const notes = useNotesStore()
    const mine = note({ id: 'n1', bodyRev: 'r1' })
    notes.items = [mine, note({ id: 'n1:conflict:r1', conflictOf: 'n1', bodyRev: 'r1' })]
    const rev = ref<string | null>('r1')
    const saving = ref(false)
    const { copy } = useNoteCopy(ref(mine), {
      changedElsewhere: ref(true),
      saving,
      lastRev: () => rev.value,
    })
    expect(copy.value?.id).toBe('n1:conflict:r1')

    // the next save continues the copy: same id, a newer revision
    rev.value = 'r2'
    notes.items = [mine, note({ id: 'n1:conflict:r1', conflictOf: 'n1', bodyRev: 'r2' })]
    saving.value = true
    await nextTick()
    saving.value = false
    await nextTick()
    expect(copy.value?.id).toBe('n1:conflict:r1')
  })

  it('shows none when no change came from elsewhere', () => {
    const notes = useNotesStore()
    const mine = note({ id: 'n1', bodyRev: 'r1' })
    notes.items = [mine, note({ id: 'n1:conflict:r1', conflictOf: 'n1', bodyRev: 'r1' })]
    const { copy } = useNoteCopy(ref(mine), {
      changedElsewhere: ref(false),
      saving: ref(false),
      lastRev: () => 'r1',
    })
    expect(copy.value).toBeNull()
  })
})
