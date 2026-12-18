import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useNotesStore } from '@/stores/notes'
import { parseEnvelope } from '@/notes/crypto/envelope'
import { openNote } from '@/notes/crypto/noteCipher'
import { cleanUpAfterEach, mountAttached, settle } from '@/components/ui/dialogTesting'
import NewNoteModal from './NewNoteModal.vue'

// The real cipher, once: the row holds a sealed envelope and none of what was typed.
cleanUpAfterEach()

describe('NewNoteModal with the real cipher', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('stores an envelope that holds the typed text sealed and opens with the password', async () => {
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'Home', color: '#00ff00' })
    const w = mountAttached(NewNoteModal, {
      props: { clients: [], projects: [], workspaces: [ws], presetWorkspaceId: ws.id },
    })
    await settle()
    await w.get('[data-test="note-title"]').setValue('Plan')
    await w.get('[data-test="note-text"]').setValue('meeting secrets')
    await w.get('input[value="encrypted"]').setValue(true)
    await w.get('[data-test="note-password"]').setValue('correct horse battery')
    await w.get('[data-test="note-password-repeat"]').setValue('correct horse battery')
    await w.get('[data-test="note-create"]').trigger('click')
    await vi.waitFor(() => expect(useNotesStore().items).toHaveLength(1), { timeout: 50_000 })
    await flushPromises()

    const [saved] = await repo.listNotes()
    expect(saved.type).toBe('encrypted')
    expect(saved.title).toBe('Plan')
    expect(parseEnvelope(saved.body)).not.toBeNull()
    expect(saved.body).not.toContain('correct horse battery')
    expect(saved.body).not.toContain('meeting secrets')
    const opened = await openNote('correct horse battery', saved.body)
    expect(opened.text).toBe('meeting secrets')
  }, 60_000)
})
