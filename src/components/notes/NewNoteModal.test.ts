import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useNotesStore } from '@/stores/notes'
import { localDay } from '@/utils/dueDate'
import { axeViolations } from '@/a11y/axeTesting'
import { announce } from '@/a11y/announcer'
import { dropPendingBodies, takeNoteKey } from '@/notes/pendingBodies'
import { control, holdCipher, unseal } from '@/notes/testing/fakeNoteCipher'
import { cleanUpAfterEach, mountAttached, settle } from '@/components/ui/dialogTesting'
import NewNoteModal from './NewNoteModal.vue'

vi.mock('@/a11y/announcer', () => ({ announce: vi.fn() }))
vi.mock('@/notes/crypto/noteCipher', async (original) => {
  const fake = await import('@/notes/testing/fakeNoteCipher')
  return {
    ...(await original<typeof import('@/notes/crypto/noteCipher')>()),
    createNoteKey: fake.createNoteKey,
    encryptNote: fake.encryptNote,
  }
})

cleanUpAfterEach()

async function world() {
  const repo = createMemoryAdapter()
  __setRepository(repo)
  const home = await repo.createWorkspace({ name: 'Home', color: '#00ff00' })
  const work = await repo.createWorkspace({ name: 'Work', color: '#0000ff' })
  const acme = await repo.createClient({ workspaceId: work.id, name: 'ACME', color: '#ff0000' })
  const site = await repo.createProject({
    workspaceId: work.id,
    clientId: acme.id,
    name: 'Website',
    color: '#ff0000',
  })
  return { home, work, acme, site }
}

type World = Awaited<ReturnType<typeof world>>

async function open(w: World, defaultWorkspaceId = w.home.id) {
  const wrapper = mountAttached(NewNoteModal, {
    props: {
      clients: [w.acme],
      projects: [w.site],
      defaultWorkspaceId,
    },
  })
  await settle()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof open>>
const field = (w: Wrapper, name: string) => w.get(`[data-test="${name}"]`)
const create = (w: Wrapper) => w.get('[data-test="note-create"]')
const isDisabled = (w: Wrapper) => create(w).attributes('disabled') !== undefined

async function encrypted(w: Wrapper, password: string, repeat = password) {
  await w.get('input[value="encrypted"]').setValue(true)
  await field(w, 'note-password').setValue(password)
  await field(w, 'note-password-repeat').setValue(repeat)
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.mocked(announce).mockClear()
  control.encryptFails = false
})
afterEach(() => {
  vi.unstubAllGlobals()
  i18n.global.locale.value = 'en'
})

describe('NewNoteModal: the fields', () => {
  it('asks for type, title, client, project and date, today by default', async () => {
    const w = await open(await world())
    expect(w.get('input[value="normal"]').element).toHaveProperty('checked', true)
    expect((field(w, 'note-date').element as HTMLInputElement).value).toBe(localDay())
    expect(field(w, 'note-title').attributes('name')).toBe('note-title')
    expect(field(w, 'note-date').attributes('name')).toBe('note-date')
    for (const name of ['note-title', 'note-date', 'note-client', 'note-project']) {
      expect(field(w, name).attributes('autocomplete')).toBe('off')
    }
    expect(w.find('[data-test="note-password"]').exists()).toBe(false)
    expect(w.text()).toContain('You cannot change the type later.')
  })

  it('puts the focus on the title', async () => {
    const w = await open(await world())
    expect(document.activeElement).toBe(field(w, 'note-title').element)
  })

  it('has two password fields for an encrypted note, named and marked as new passwords', async () => {
    const w = await open(await world())
    await w.get('input[value="encrypted"]').setValue(true)
    for (const [test, name] of [
      ['note-password', 'note-password'],
      ['note-password-repeat', 'note-password-repeat'],
    ]) {
      const input = field(w, test)
      expect(input.attributes('type')).toBe('password')
      expect(input.attributes('name')).toBe(name)
      expect(input.attributes('autocomplete')).toBe('new-password')
    }
    expect(w.text()).toContain('The title stays readable, also without the password.')
    expect(w.text()).toContain(
      'If you forget this password, the note is lost. Nobody can reset it, not even us.',
    )
  })

  it('takes the workspace of the project, and shows the project’s client as text', async () => {
    const w0 = await world()
    const w = await open(w0)
    await field(w, 'note-client').setValue(w0.acme.id)
    await field(w, 'note-project').setValue(w0.site.id)
    expect((field(w, 'note-client').element as HTMLSelectElement).value).toBe('')
    expect(w.get('[data-test="note-project-client"]').text()).toContain('ACME')
    await field(w, 'note-title').setValue('Kickoff')
    await create(w).trigger('click')
    await flushPromises()
    const [saved] = useNotesStore().items
    expect(saved).toMatchObject({
      workspaceId: w0.work.id,
      projectId: w0.site.id,
      clientId: null,
      title: 'Kickoff',
      type: 'normal',
      body: '',
      noteDate: localDay(),
    })
  })

  it('takes the workspace of the client, and picking a client clears the project', async () => {
    const w0 = await world()
    const w = await open(w0)
    await field(w, 'note-project').setValue(w0.site.id)
    await field(w, 'note-client').setValue(w0.acme.id)
    expect((field(w, 'note-project').element as HTMLSelectElement).value).toBe('')
    await create(w).trigger('click')
    await flushPromises()
    expect(useNotesStore().items[0]).toMatchObject({
      workspaceId: w0.work.id,
      clientId: w0.acme.id,
      projectId: null,
    })
  })

  it('uses the default workspace when no client or project is chosen', async () => {
    const w0 = await world()
    const w = await open(w0)
    await create(w).trigger('click')
    await flushPromises()
    expect(useNotesStore().items[0].workspaceId).toBe(w0.home.id)
  })
})

describe('NewNoteModal: creating an encrypted note', () => {
  it('stays disabled under 8 characters and when the passwords differ', async () => {
    const w = await open(await world())
    await encrypted(w, 'short77')
    expect(isDisabled(w)).toBe(true)
    await field(w, 'note-password').setValue('long enough')
    await field(w, 'note-password-repeat').setValue('long enough!')
    expect(isDisabled(w)).toBe(true)
    expect(w.text()).toContain('The passwords do not match.')
    await field(w, 'note-password-repeat').setValue('long enough')
    expect(isDisabled(w)).toBe(false)
    expect(w.text()).not.toContain('The passwords do not match.')
  })

  it('keeps no password once the note is normal again', async () => {
    const w = await open(await world())
    await encrypted(w, 'correct horse')
    await w.get('input[value="normal"]').setValue(true)
    await w.get('input[value="encrypted"]').setValue(true)
    expect((field(w, 'note-password').element as HTMLInputElement).value).toBe('')
    expect((field(w, 'note-password-repeat').element as HTMLInputElement).value).toBe('')
  })

  it('says the passwords differ once the second could be the whole, not at the first key', async () => {
    const w = await open(await world())
    await w.get('input[value="encrypted"]').setValue(true)
    await field(w, 'note-password').setValue('correct horse')
    await field(w, 'note-password-repeat').setValue('c')
    expect(w.find('[data-test="note-password-repeat"][aria-invalid="true"]').exists()).toBe(false)
    expect(w.text()).not.toContain('The passwords do not match.')
    await field(w, 'note-password-repeat').setValue('correct horsX')
    expect(w.text()).toContain('The passwords do not match.')
    await field(w, 'note-password-repeat').setValue('co')
    await field(w, 'note-password-repeat').trigger('blur')
    expect(w.text()).toContain('The passwords do not match.')
  })

  it('counts characters, not UTF-16 units', async () => {
    const w = await open(await world())
    await encrypted(w, '😀'.repeat(7)) // 14 units, 7 characters
    expect(isDisabled(w)).toBe(true)
    await encrypted(w, '😀'.repeat(8))
    expect(isDisabled(w)).toBe(false)
  })

  it('counts after NFC: a letter and its accent are one character', async () => {
    const w = await open(await world())
    await encrypted(w, 'é'.repeat(7) + 'x') // 15 code points, 8 after NFC
    expect(isDisabled(w)).toBe(false)
    await encrypted(w, 'é'.repeat(7)) // 14 code points, 7 after NFC
    expect(isDisabled(w)).toBe(true)
  })

  it('stores an envelope that opens with the password, and announces it', async () => {
    const w0 = await world()
    const w = await open(w0)
    await field(w, 'note-title').setValue('Plan')
    await encrypted(w, 'correct horse')
    await create(w).trigger('click')
    await flushPromises()
    const [saved] = useNotesStore().items
    expect(saved).toMatchObject({ type: 'encrypted', title: 'Plan' })
    expect(unseal(saved.body)).toEqual({ password: 'correct horse', text: '' })
    expect(w.emitted('created')).toEqual([[saved.id]])
    expect(announce).toHaveBeenCalledTimes(1)
    expect(vi.mocked(announce).mock.calls[0][0]).not.toContain('correct horse')
  })

  it('hands the key it made to the note’s page, and a normal note none', async () => {
    const w = await open(await world())
    await encrypted(w, 'correct horse')
    await create(w).trigger('click')
    await flushPromises()
    const [saved] = useNotesStore().items
    const key = takeNoteKey(saved.id)
    expect(key).not.toBeNull()
    expect(takeNoteKey(saved.id)).toBeNull()
    dropPendingBodies()

    const normal = await open(await world())
    await create(normal).trigger('click')
    await flushPromises()
    const made = useNotesStore().items.find((n) => n.id !== saved.id)!
    expect(made.type).toBe('normal')
    expect(takeNoteKey(made.id)).toBeNull()
  })

  it('shows a busy state while the key is made, and cannot be sent twice', async () => {
    const w = await open(await world())
    await encrypted(w, 'correct horse')
    const release = holdCipher()
    await create(w).trigger('click')
    await flushPromises()
    expect(create(w).attributes('disabled')).toBeDefined()
    expect(create(w).attributes('aria-busy')).toBe('true')
    expect(create(w).text()).toBe('Creating…')
    await w.get('form').trigger('submit')
    release()
    await flushPromises()
    expect(useNotesStore().items).toHaveLength(1)
    expect(w.emitted('created')).toHaveLength(1)
  })

  it('says so when it could not be created, and keeps the dialog', async () => {
    const w = await open(await world())
    await encrypted(w, 'correct horse')
    control.encryptFails = true
    await create(w).trigger('click')
    await flushPromises()
    expect(w.get('[data-test="note-error"]').text()).toBe('The note could not be created.')
    // the alert says it; announcing it too would read it twice
    expect(announce).not.toHaveBeenCalled()
    expect(w.emitted('created')).toBeUndefined()
    expect(useNotesStore().items).toHaveLength(0)
    expect(isDisabled(w)).toBe(false)
  })

  it('does not put the password into the page', async () => {
    const w = await open(await world())
    await encrypted(w, 'correct horse')
    await create(w).trigger('click')
    await flushPromises()
    const repo = await getRepository()
    expect(JSON.stringify(await repo.listNotes())).not.toContain('correct horse')
    expect(location.href).not.toContain('correct')
    expect(JSON.stringify(localStorage)).not.toContain('correct')
    expect(JSON.stringify(getActivePinia()!.state.value)).not.toContain('correct horse')
    w.unmount()
    expect(document.body.innerHTML).not.toContain('correct horse')
    expect(
      [...document.querySelectorAll('input')].some((i) => i.value.includes('correct horse')),
    ).toBe(false)
  })

  it('says why Create is off when there is no workspace', async () => {
    const w0 = await world()
    const w = await open(w0, '')
    await field(w, 'note-title').setValue('Plain')
    expect(isDisabled(w)).toBe(true)
    const why = w.get('[data-test="note-no-workspace"]')
    expect(why.text()).toBe('Create a workspace first, then you can add notes.')
    expect(create(w).attributes('aria-describedby')).toBe(why.attributes('id'))
  })

  it('is told in German when there is no workspace', async () => {
    i18n.global.locale.value = 'de'
    const w = await open(await world(), '')
    expect(w.get('[data-test="note-no-workspace"]').text()).toBe(
      'Lege zuerst einen Arbeitsbereich an, dann kannst du Notizen hinzufügen.',
    )
  })
})

describe('NewNoteModal: without a secure connection', () => {
  it('disables the encrypted choice, says why, and still makes a normal note', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    const w0 = await world()
    const w = await open(w0)
    expect(w.get('input[value="encrypted"]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-test="note-type-reason"]').text()).toBe(
      'Encrypted notes need a secure (https) connection.',
    )
    await field(w, 'note-title').setValue('Plain')
    expect(isDisabled(w)).toBe(false)
    await create(w).trigger('click')
    await flushPromises()
    expect(useNotesStore().items[0]).toMatchObject({ type: 'normal', title: 'Plain' })
  })
})

describe('NewNoteModal: closing and language', () => {
  it('emits close on Cancel', async () => {
    const w = await open(await world())
    await field(w, 'note-cancel').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('is in German', async () => {
    i18n.global.locale.value = 'de'
    const w = await open(await world())
    expect(w.text()).toContain('Du kannst die Art später nicht ändern.')
    expect(w.get('input[value="encrypted"]').element.closest('label')?.textContent).toContain(
      'Verschlüsselt',
    )
    await w.get('input[value="encrypted"]').setValue(true)
    expect(w.text()).toContain('Der Titel bleibt lesbar, auch ohne Passwort.')
    expect(w.text()).toContain('Wenn du dieses Passwort vergisst, ist die Notiz verloren.')
  })

  it('has nothing axe finds wrong, as normal or encrypted', async () => {
    const w = await open(await world())
    expect(await axeViolations(document.body)).toEqual([])
    await encrypted(w, 'correct horse', 'different')
    expect(await axeViolations(document.body)).toEqual([])
  })
})
