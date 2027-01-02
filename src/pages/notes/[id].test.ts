import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { NOTE_TEXT_MAX_BYTES, type Note } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import { announcements } from '@/a11y/announcer'
import { axeViolations } from '@/a11y/axeTesting'
import { createNoteKey } from '@/notes/crypto/noteCipher'
import { dropPendingBodies, handOverNoteKey } from '@/notes/pendingBodies'
import { holdCipher, seal, unseal } from '@/notes/testing/fakeNoteCipher'
import { setVisibility } from '@/notes/testing/noteHarness'
import { settle } from '@/components/ui/dialogTesting'
import NotePage from './[id].vue'

vi.mock('@/composables/useBreadcrumbs', () => ({ useBreadcrumbs: () => {} }))

/** Where the page was when the cipher was asked to open a note. */
const atOpening: string[] = []
vi.mock('@/notes/crypto/noteCipher', async (original) => {
  const fake = await import('@/notes/testing/fakeNoteCipher')
  return {
    ...(await original<typeof import('@/notes/crypto/noteCipher')>()),
    createNoteKey: fake.createNoteKey,
    encryptNote: fake.encryptNote,
    openNote: (password: string, body: string) => {
      atOpening.push(document.querySelector('[data-test="note-unlock-submit"]')?.textContent ?? '')
      return fake.openNote(password, body)
    },
  }
})

const PASSWORD = 'correct horse'
const stub = { template: '<div />' }

async function seed() {
  const repo = await getRepository()
  const home = await repo.createWorkspace({ name: 'Home', color: '#00ff00' })
  const work = await repo.createWorkspace({ name: 'Work', color: '#0000ff' })
  const acme = await repo.createClient({ workspaceId: work.id, name: 'ACME', color: '#ff0000' })
  const site = await repo.createProject({
    workspaceId: work.id,
    clientId: acme.id,
    name: 'Website',
    color: '#ff0000',
  })
  const add = (over: Record<string, unknown>) =>
    repo.createNote({
      workspaceId: home.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'Plain',
      body: 'Plain words',
      noteDate: '2026-12-17',
      ...over,
    } as Parameters<typeof repo.createNote>[0])
  const plain = await add({})
  const vault = await add({
    title: 'Vault',
    type: 'encrypted',
    body: seal(PASSWORD, 'hidden words'),
  })
  const unknown = await add({ title: 'From the future', body: '' })
  return { repo, home, work, acme, site, plain, vault, unknown, add }
}

type World = Awaited<ReturnType<typeof seed>>

let router: Router
let mounted: ReturnType<typeof mount> | null = null

async function openPage(id: string) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: stub },
      { path: '/notes/:id', component: NotePage },
    ],
  })
  await router.push(`/notes/${id}`)
  await router.isReady()
  mounted = mount(NotePage, { attachTo: document.body, global: { plugins: [router] } })
  await settle()
  return mounted
}

const find = (test: string) => document.querySelector<HTMLElement>(`[data-test="${test}"]`)
const get = <T extends HTMLElement = HTMLElement>(test: string) => {
  const el = find(test) as T | null
  if (!el) throw new Error(`no [data-test="${test}"] on the page`)
  return el
}
const text = () => document.body.textContent ?? ''
/** The text fields other than the title's: where the note's own text would be. */
const textFields = () =>
  [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].filter(
    (t) => t.dataset.test !== 'note-title',
  )

/** An action from the note's "…" menu. */
async function menu(test: string) {
  get('note-more').click()
  await settle()
  return get(test)
}

/** Chooses an action from the note's "…" menu. */
async function choose(test: string) {
  const item = await menu(test)
  item.click()
}

/** Opens a place's select box and picks the option with this text. */
async function pick(testid: string, label: string) {
  get(testid).click()
  await settle()
  const option = [...document.querySelectorAll<HTMLElement>(`[data-test="${testid}-opt"]`)].find(
    (o) => o.textContent?.trim() === label,
  )
  if (!option) throw new Error(`no option ${label} in ${testid}`)
  option.click()
  await settle()
}

function type(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

async function unlock(password = PASSWORD) {
  type(get<HTMLInputElement>('note-unlock'), password)
  get('note-unlock-form').dispatchEvent(new Event('submit', { cancelable: true }))
  await nextTick()
  await vi.waitFor(() =>
    expect(find('note-unlock-submit')?.textContent?.trim()).not.toBe('Unlocking…'),
  )
  await settle()
}

async function edit() {
  get('md-view').click()
  await settle()
  return get<HTMLTextAreaElement>('md-input')
}

async function stored(id: string): Promise<Note> {
  return (await (await getRepository()).listNotes()).find((n) => n.id === id)!
}

describe('the note page', () => {
  let w: World

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    setVisibility('visible')
    atOpening.length = 0
    w = await seed()
  })
  afterEach(() => {
    mounted?.unmount()
    mounted = null
    dropPendingBodies()
    document.body.innerHTML = ''
    i18n.global.locale.value = 'en'
    vi.restoreAllMocks()
  })

  describe('a locked note', () => {
    it('shows title, day and place and the password form, and nothing of the text', async () => {
      await openPage(w.vault.id)
      expect(get<HTMLInputElement>('note-title').value).toBe('Vault')
      expect(get<HTMLInputElement>('note-date').value).toBe('2026-12-17')
      expect(textFields()).toEqual([])
      expect(document.body.innerHTML).not.toContain('hidden words')
      const field = get<HTMLInputElement>('note-unlock')
      expect(field.name).toBe('note-unlock')
      expect(field.autocomplete).toBe('off')
      expect(field.type).toBe('password')
    })

    it('says a wrong password inline, empties the field and keeps the focus there', async () => {
      await openPage(w.vault.id)
      get<HTMLInputElement>('note-unlock').focus()
      await unlock('wrong password')
      expect(get('note-wrong-password').textContent).toContain('does not open this note')
      expect(text()).not.toContain('wrong password')
      expect(get<HTMLInputElement>('note-unlock').value).toBe('')
      expect(document.activeElement).toBe(get('note-unlock'))
      expect(document.body.innerHTML).not.toContain('hidden words')
    })

    it('opens with the right password, after a wrong one, and empties the field', async () => {
      const page = await openPage(w.vault.id)
      await unlock('wrong password')
      await unlock()
      expect(find('note-wrong-password')).toBeNull()
      expect(find('note-unlock')).toBeNull()
      expect(get('md-view').textContent).toContain('hidden words')
      expect(page.html()).not.toContain(PASSWORD)
    })

    it('puts the focus on the text after the right password', async () => {
      await openPage(w.vault.id)
      await unlock()
      expect(document.activeElement).toBe(get('md-view'))
    })

    it('shows “Unlocking…” before the key work starts', async () => {
      await openPage(w.vault.id)
      type(get<HTMLInputElement>('note-unlock'), PASSWORD)
      get('note-unlock-form').dispatchEvent(new Event('submit', { cancelable: true }))
      await vi.waitFor(() => expect(atOpening).toHaveLength(1))
      expect(atOpening[0]).toContain('Unlocking…')
    })

    it('has the field first and the button next in the tab order, and sends on Enter', async () => {
      await openPage(w.vault.id)
      const form = get('note-unlock-form')
      const tabbable = [...form.querySelectorAll('input, button, a, select, textarea')]
      expect(tabbable.map((el) => el.getAttribute('data-test'))).toEqual([
        'note-unlock',
        'note-unlock-submit',
      ])
      expect(form.querySelector('button')?.getAttribute('type')).toBe('submit')
    })

    it('changes the title, and the body stays the same', async () => {
      await openPage(w.vault.id)
      const title = get<HTMLInputElement>('note-title')
      type(title, 'Vault of secrets')
      title.dispatchEvent(new Event('blur'))
      await vi.waitFor(async () =>
        expect((await stored(w.vault.id)).title).toBe('Vault of secrets'),
      )
      const after = await stored(w.vault.id)
      expect(after.body).toBe(w.vault.body)
      expect(after.bodyRev).toBe(w.vault.bodyRev)
    })

    it('saves the title on Enter too, and takes no more than the longest title', async () => {
      await openPage(w.vault.id)
      const title = get<HTMLInputElement>('note-title')
      expect(title.maxLength).toBe(200)
      title.focus()
      type(title, '  Renamed  ')
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(async () => expect((await stored(w.vault.id)).title).toBe('Renamed'))
    })

    it('changes the day, and the place in one update that takes the workspace along', async () => {
      await openPage(w.vault.id)
      const update = vi.spyOn(await getRepository(), 'updateNote')
      type(get<HTMLInputElement>('note-date'), '2026-12-01')
      await vi.waitFor(async () => expect((await stored(w.vault.id)).noteDate).toBe('2026-12-01'))
      await pick('note-workspace', 'Work')
      await vi.waitFor(async () => expect((await stored(w.vault.id)).workspaceId).toBe(w.work.id))
      await settle()
      update.mockClear()
      await pick('note-client', 'ACME')
      await vi.waitFor(async () => expect((await stored(w.vault.id)).clientId).toBe(w.acme.id))
      expect(await stored(w.vault.id)).toMatchObject({ projectId: null, workspaceId: w.work.id })
      expect(update).toHaveBeenCalledTimes(1)
      update.mockClear()
      await settle()
      await pick('note-project', 'Website')
      await vi.waitFor(async () => expect((await stored(w.vault.id)).projectId).toBe(w.site.id))
      expect(update).toHaveBeenCalledTimes(1)
      expect(await stored(w.vault.id)).toMatchObject({
        workspaceId: w.work.id,
        projectId: w.site.id,
        clientId: null,
      })
    })

    it('names the note’s workspace also once that is archived', async () => {
      const repo = await getRepository()
      const home = (await repo.listWorkspaces()).find((ws) => ws.id === w.vault.workspaceId)!
      await repo.updateWorkspace({ ...home, archived: true }, home)
      await openPage(w.vault.id)
      expect(get('note-workspace').textContent).toContain('Home')
    })

    it('shows the stored place again when a change of it is refused', async () => {
      await openPage(w.vault.id)
      const repo = await getRepository()
      vi.spyOn(repo, 'updateNote').mockRejectedValue(new Error('refused'))
      vi.spyOn(console, 'error').mockImplementation(() => {})
      get('note-workspace').focus()
      await pick('note-workspace', 'Work')
      await vi.waitFor(() => expect(find('note-meta-error')).not.toBeNull())
      await settle()
      expect(get('note-workspace').textContent).toContain('Home')
      expect(document.activeElement).toBe(get('note-workspace'))
    })

    it('has nothing axe finds wrong', async () => {
      await openPage(w.vault.id)
      expect(await axeViolations(document.body)).toEqual([])
    })
  })

  describe('an open note', () => {
    it('has nothing axe finds wrong, open and in the editor', async () => {
      await openPage(w.vault.id)
      await unlock()
      expect(await axeViolations(document.body)).toEqual([])
      await edit()
      expect(await axeViolations(document.body)).toEqual([])
    })

    it('turns the browser’s helpers off in an encrypted note, and not in a normal one', async () => {
      await openPage(w.vault.id)
      await unlock()
      const area = await edit()
      expect(area.getAttribute('spellcheck')).toBe('false')
      expect(area.getAttribute('autocorrect')).toBe('off')
      expect(area.getAttribute('autocapitalize')).toBe('off')
      expect(area.getAttribute('data-gramm')).toBe('false')
      mounted?.unmount()
      document.body.innerHTML = ''

      await openPage(w.plain.id)
      const plain = await edit()
      expect(plain.hasAttribute('spellcheck')).toBe(false)
    })

    it('removes every trace of the text when the page is hidden', async () => {
      await openPage(w.vault.id)
      await unlock()
      expect(document.body.innerHTML).toContain('hidden words')
      setVisibility('hidden')
      await settle()
      expect(document.body.innerHTML).not.toContain('hidden words')
      expect(textFields()).toEqual([])
      expect(find('note-unlock')).not.toBeNull()
    })

    it('removes the text of a note being edited, and what was typed', async () => {
      await openPage(w.vault.id)
      await unlock()
      const area = await edit()
      type(area, 'hidden words and more typing')
      setVisibility('hidden')
      await settle()
      expect(document.body.innerHTML).not.toContain('typing')
      expect(textFields()).toEqual([])
    })

    it('closes the change-password dialog when the note locks', async () => {
      await openPage(w.vault.id)
      await unlock()
      await choose('note-change-password')
      await settle()
      expect(find('change-password-modal')).not.toBeNull()
      setVisibility('hidden')
      await settle()
      expect(find('change-password-modal')).toBeNull()
    })

    it('locks on "Lock now", announces it and moves the focus to the password', async () => {
      await openPage(w.vault.id)
      await unlock()
      get('note-lock').click()
      await settle()
      expect(find('note-unlock')).not.toBeNull()
      expect(document.body.innerHTML).not.toContain('hidden words')
      expect(document.activeElement).toBe(get('note-unlock'))
      await vi.waitFor(() => expect(announcements.value.polite).toBe('Note locked'))
    })

    it('has nothing to lock or change the password of in a normal note', async () => {
      await openPage(w.plain.id)
      expect(find('note-lock')).toBeNull()
      expect(await menu('note-delete')).not.toBeNull()
      expect(find('note-change-password')).toBeNull()
      expect(get('md-view').textContent).toContain('Plain words')
    })

    it('saves what was typed when the page is hidden at once, with no blur', async () => {
      await openPage(w.plain.id)
      const area = await edit()
      type(area, 'Plain words, typed just now')
      setVisibility('hidden')
      await vi.waitFor(async () =>
        expect((await stored(w.plain.id)).body).toBe('Plain words, typed just now'),
      )
    })

    it('saves an encrypted note locked at once, in its envelope', async () => {
      await openPage(w.vault.id)
      await unlock()
      const area = await edit()
      type(area, 'new hidden words')
      setVisibility('hidden')
      await vi.waitFor(async () =>
        expect(unseal((await stored(w.vault.id)).body)).toEqual({
          password: PASSWORD,
          text: 'new hidden words',
        }),
      )
    })

    it('saves on blur, and shows Saved, Saving… and Not saved yet', async () => {
      await openPage(w.plain.id)
      expect(get('note-state').textContent).toBe('Saved')
      const area = await edit()
      type(area, 'Changed')
      await settle()
      expect(get('note-state').textContent).toBe('Not saved yet')
      await nextTick()
      const repo = await getRepository()
      const save = repo.saveNoteBody.bind(repo)
      let finish = () => {}
      const held = new Promise<void>((resolve) => (finish = resolve))
      vi.spyOn(repo, 'saveNoteBody').mockImplementation(async (...args) => {
        await held
        return save(...args)
      })
      area.dispatchEvent(new Event('blur'))
      await vi.waitFor(() => expect(get('note-state').textContent).toBe('Saving…'))
      finish()
      await vi.waitFor(async () => expect((await stored(w.plain.id)).body).toBe('Changed'))
      await vi.waitFor(() => expect(get('note-state').textContent).toBe('Saved'))
    })

    it('says Not saved yet, and that it is tried again, when a save fails', async () => {
      const repo = await getRepository()
      vi.spyOn(repo, 'saveNoteBody').mockRejectedValue(new Error('disk full'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await openPage(w.plain.id)
      const area = await edit()
      type(area, 'Changed')
      await nextTick()
      area.dispatchEvent(new Event('blur'))
      await vi.waitFor(() => expect(find('note-save-hint')?.textContent).toContain('tried again'))
      expect(get('note-state').textContent).toBe('Not saved yet')
      expect(get('note-save-hint').getAttribute('role')).toBe('status')
    })

    it('shows the old text and says why when a text is too long', async () => {
      await openPage(w.plain.id)
      const area = await edit()
      type(area, 'x'.repeat(NOTE_TEXT_MAX_BYTES + 1))
      await settle()
      expect(area.value).toBe('Plain words')
      const message = get('note-too-long')
      expect(message.textContent).toContain('at most 200 KB')
      expect(message.getAttribute('role')).toBe('status')
      type(area, 'Plain words, more')
      await settle()
      expect(find('note-too-long')).toBeNull()
    })

    it('puts the text back on Escape', async () => {
      await openPage(w.plain.id)
      const area = await edit()
      type(area, 'Plain words and a change')
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await settle()
      expect(get('md-view').textContent).toContain('Plain words')
      expect(get('md-view').textContent).not.toContain('a change')
    })

    it('can be deleted after a confirmation, and goes back to the notes', async () => {
      await openPage(w.plain.id)
      await choose('note-delete')
      await settle()
      get('confirm-cancel').click()
      await settle()
      expect(await stored(w.plain.id)).toBeDefined()
      await choose('note-delete')
      await settle()
      get('confirm-ok').click()
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/notes'))
      expect((await (await getRepository()).listNotes()).some((n) => n.id === w.plain.id)).toBe(
        false,
      )
    })
  })

  describe('changing the password', () => {
    async function openDialog() {
      await openPage(w.vault.id)
      await unlock()
      await choose('note-change-password')
      await settle()
    }

    it('asks for the new password twice and not for the old, and says what backups do', async () => {
      await openDialog()
      const dialog = get('change-password-modal')
      const inputs = [...dialog.querySelectorAll('input')]
      expect(inputs.map((i) => i.autocomplete)).toEqual(['new-password', 'new-password'])
      expect(inputs).toHaveLength(2)
      expect(dialog.textContent).toContain(
        'Older versions of this note in our backups still open with the old password.',
      )
      expect(dialog.textContent).toContain('Nobody can reset it')
      expect(await axeViolations(document.body)).toEqual([])
    })

    it('needs a long enough password, twice the same', async () => {
      await openDialog()
      const submit = get<HTMLButtonElement>('change-password-submit')
      type(get<HTMLInputElement>('note-password'), 'short')
      type(get<HTMLInputElement>('note-password-repeat'), 'short')
      await settle()
      expect(submit.disabled).toBe(true)
      type(get<HTMLInputElement>('note-password'), 'a new password')
      type(get<HTMLInputElement>('note-password-repeat'), 'a new passwor')
      await settle()
      expect(submit.disabled).toBe(true)
      type(get<HTMLInputElement>('note-password-repeat'), 'a new password')
      await settle()
      expect(submit.disabled).toBe(false)
    })

    it('stores the note under the new password only, and closes the dialog empty', async () => {
      await openDialog()
      type(get<HTMLInputElement>('note-password'), 'a new password')
      type(get<HTMLInputElement>('note-password-repeat'), 'a new password')
      await settle()
      get('change-password-submit').click()
      await vi.waitFor(() => expect(find('change-password-modal')).toBeNull())
      await vi.waitFor(async () =>
        expect(unseal((await stored(w.vault.id)).body)).toEqual({
          password: 'a new password',
          text: 'hidden words',
        }),
      )
      expect(document.body.innerHTML).not.toContain('a new password')
      get('note-lock').click()
      await settle()
      await unlock(PASSWORD)
      expect(find('note-wrong-password')).not.toBeNull()
      await unlock('a new password')
      expect(get('md-view').textContent).toContain('hidden words')
    })

    it('goes with Cancel and keeps nothing typed', async () => {
      await openDialog()
      type(get<HTMLInputElement>('note-password'), 'a new password')
      get('change-password-cancel').click()
      await settle()
      expect(find('change-password-modal')).toBeNull()
      await choose('note-change-password')
      await settle()
      expect(get<HTMLInputElement>('note-password').value).toBe('')
    })
  })

  describe('a note just made', () => {
    it('opens without asking for the password, with an empty text', async () => {
      const made = await w.add({ title: 'New', type: 'encrypted', body: seal(PASSWORD, '') })
      await useNotesStore().load()
      handOverNoteKey(made.id, await createNoteKey(PASSWORD))
      await openPage(made.id)
      expect(find('note-unlock')).toBeNull()
      expect(find('md-empty')).not.toBeNull()
      expect(get('note-lock')).toBeDefined()
    })

    it('asks for the password when no key was handed over', async () => {
      const made = await w.add({ title: 'New', type: 'encrypted', body: seal(PASSWORD, '') })
      await useNotesStore().load()
      await openPage(made.id)
      expect(find('note-unlock')).not.toBeNull()
    })

    it('asks for the password when the key was dropped, as after signing out', async () => {
      const made = await w.add({ title: 'New', type: 'encrypted', body: seal(PASSWORD, '') })
      await useNotesStore().load()
      handOverNoteKey(made.id, await createNoteKey(PASSWORD))
      dropPendingBodies()
      await openPage(made.id)
      expect(find('note-unlock')).not.toBeNull()
    })
  })

  describe('notes that are not plain', () => {
    it('says that a deleted or unknown note does not exist, with a way back', async () => {
      await openPage('nothing-here')
      expect(get('note-not-found').textContent).toContain('This note does not exist (any more).')
      expect(get('note-not-found').querySelector('a')?.getAttribute('href')).toBe('/notes')
      expect(find('md-view')).toBeNull()
    })

    it('says so in German', async () => {
      i18n.global.locale.value = 'de'
      await openPage('nothing-here')
      expect(text()).toContain('Diese Notiz gibt es nicht (mehr).')
    })

    it('says a note of an unknown type needs the app updated, and shows no editor', async () => {
      const repo = await getRepository()
      const list = repo.listNotes.bind(repo)
      vi.spyOn(repo, 'listNotes').mockImplementation(async () =>
        (await list()).map((n) => (n.id === w.unknown.id ? { ...n, type: 'drawing' } : n)),
      )
      await openPage(w.unknown.id)
      expect(get('note-unreadable').textContent).toContain('Update the app')
      expect(find('note-unlock')).toBeNull()
      expect(textFields()).toEqual([])
      expect(find('md-empty')).toBeNull()
    })

    it('links a second version to the note it is a copy of', async () => {
      const repo = await getRepository()
      const copy = await w.add({ title: 'Plain', body: 'Mine' })
      const list = repo.listNotes.bind(repo)
      vi.spyOn(repo, 'listNotes').mockImplementation(async () =>
        (await list()).map((n) => (n.id === copy.id ? { ...n, conflictOf: w.plain.id } : n)),
      )
      await openPage(copy.id)
      const header = get('note-conflict')
      expect(header.textContent?.trim()).toBe('Second version of Plain')
      expect(get('note-original').getAttribute('href')).toBe(`/notes/${w.plain.id}`)
    })

    it('names a second version without a link when the original is gone', async () => {
      const repo = await getRepository()
      const copy = await w.add({ title: 'Plain', body: 'Mine' })
      const list = repo.listNotes.bind(repo)
      vi.spyOn(repo, 'listNotes').mockImplementation(async () =>
        (await list())
          .filter((n) => n.id !== w.plain.id)
          .map((n) => (n.id === copy.id ? { ...n, conflictOf: w.plain.id } : n)),
      )
      await openPage(copy.id)
      expect(get('note-conflict').textContent?.trim()).toBe('Second version of Plain')
      expect(find('note-original')).toBeNull()
    })
  })

  describe('a change from another device', () => {
    it('says so, and links to the copy once it has arrived', async () => {
      const repo = await getRepository()
      await openPage(w.plain.id)
      const area = await edit()
      type(area, 'My version')
      await nextTick()
      area.dispatchEvent(new Event('blur'))
      await vi.waitFor(async () => expect((await stored(w.plain.id)).body).toBe('My version'))
      await flushPromises()
      const mine = await stored(w.plain.id)

      // another device's text arrives while this one has typed on
      type(await edit(), 'My version, typed on')
      const save = repo.saveNoteBody.bind(repo)
      await save(w.plain.id, 'Their version', 'elsewhere')
      await useNotesStore().load()
      await settle()
      expect(get('note-changed-elsewhere').textContent).toContain(
        'This note was changed on another device. Your version is kept as a second note.',
      )
      expect(get('note-changed-elsewhere').getAttribute('role')).toBe('status')
      expect(find('note-copy')).toBeNull()

      // the server's copy of what this device sent
      const list = repo.listNotes.bind(repo)
      vi.spyOn(repo, 'listNotes').mockImplementation(async () => [
        ...(await list()),
        { ...mine, id: `${w.plain.id}:conflict:${mine.bodyRev}`, conflictOf: w.plain.id },
      ])
      await useNotesStore().load()
      await settle()
      expect(get('note-copy').getAttribute('href')).toBe(
        `/notes/${w.plain.id}:conflict:${mine.bodyRev}`,
      )
    })
  })

  describe('going from one note to another', () => {
    const other = () => w.add({ title: 'Other', body: 'Other words' })

    it('closes the editor of the first note, and the next shows its own text', async () => {
      const second = await other()
      await useNotesStore().load()
      await openPage(w.plain.id)
      const area = await edit()
      type(area, 'Plain words, changed')
      await nextTick()
      await router.push(`/notes/${second.id}`)
      await settle()
      expect(textFields()).toEqual([])
      expect(get('md-view').textContent).toContain('Other words')
      expect(get<HTMLInputElement>('note-title').value).toBe('Other')
    })

    it('drops an open delete question: nothing is deleted', async () => {
      const second = await other()
      await useNotesStore().load()
      await openPage(w.plain.id)
      await choose('note-delete')
      await settle()
      expect(find('confirm-dialog')).not.toBeNull()
      await router.push(`/notes/${second.id}`)
      await settle()
      expect(find('confirm-dialog')).toBeNull()
      expect(await stored(second.id)).toBeDefined()
      expect(await stored(w.plain.id)).toBeDefined()
    })

    it('drops an open change-password dialog and the page’s own messages', async () => {
      const second = await other()
      await useNotesStore().load()
      await openPage(w.vault.id)
      await unlock()
      await choose('note-change-password')
      await settle()
      await router.push(`/notes/${second.id}`)
      await settle()
      expect(find('change-password-modal')).toBeNull()
    })

    it('leaves no trace of an open encrypted note’s text', async () => {
      const second = await other()
      await useNotesStore().load()
      await openPage(w.vault.id)
      await unlock()
      const area = await edit()
      type(area, 'hidden words, edited')
      await nextTick()
      await router.push(`/notes/${second.id}`)
      await settle()
      expect(document.body.innerHTML).not.toContain('hidden words')
      expect(textFields().map((t) => t.value)).toEqual([])
    })
  })

  describe('the layout', () => {
    it('leads back to the notes, keeping an open side panel', async () => {
      await openPage(w.plain.id)
      expect(get('note-back').getAttribute('href')).toBe('/notes')
      await router.push(`/notes/${w.plain.id}?panel=day-review`)
      await settle()
      expect(get('note-back').getAttribute('href')).toBe('/notes?panel=day-review')
    })

    it('keeps "Delete note" in the "…" menu, away from the text', async () => {
      await openPage(w.plain.id)
      expect(find('note-delete')).toBeNull()
      expect(get('note-more').getAttribute('aria-label')).toBe('More actions for this note')
      expect((await menu('note-delete')).textContent).toContain('Delete note')
    })

    it('says why a locked note shows no text, and marks it encrypted', async () => {
      await openPage(w.vault.id)
      const form = get('note-unlock-form')
      expect(form.querySelector('h2')?.textContent).toBe('This note is encrypted')
      expect(form.getAttribute('aria-labelledby')).toBe(form.querySelector('h2')?.id)
      expect(get('note-encrypted-badge').textContent).toContain('Encrypted')
      expect(find('note-more')).toBeNull()
    })

    it('shows a long title whole, in a field that wraps', async () => {
      await openPage(w.plain.id)
      expect(get('note-title').tagName).toBe('TEXTAREA')
      expect(find('note-encrypted-badge')).toBeNull()
    })

    it('is in German', async () => {
      i18n.global.locale.value = 'de'
      await openPage(w.vault.id)
      expect(get('note-unlock-form').querySelector('h2')?.textContent).toBe(
        'Diese Notiz ist verschlüsselt',
      )
      expect(get('note-back').textContent?.trim()).toBe('Notizen')
    })
  })

  describe('pin and colour', () => {
    const stored = async (id: string) =>
      (await (await getRepository()).listNotes()).find((n) => n.id === id)

    it('pins a locked encrypted note and colours it, without opening it', async () => {
      await openPage(w.vault.id)
      const pin = get('note-pin')
      expect(pin.getAttribute('aria-pressed')).toBe('false')
      expect(pin.getAttribute('aria-label')).toBe('Pin “Vault”')
      pin.click()
      await settle()
      expect((await stored(w.vault.id))?.pinned).toBe(true)
      expect(get('note-pin').getAttribute('aria-pressed')).toBe('true')
      await vi.waitFor(() => expect(announcements.value.polite).toBe('Note pinned'))

      get('note-color').click()
      await settle()
      expect(get('note-color-yellow').getAttribute('aria-checked')).toBe('false')
      expect(get('note-color-none').getAttribute('aria-checked')).toBe('true')
      get('note-color-yellow').click()
      await settle()
      expect((await stored(w.vault.id))?.color).toBe('yellow')
      const page = document.querySelector<HTMLElement>('.note-page')!
      expect(page.style.getPropertyValue('--note-bg')).toContain('--note-yellow')
      // still locked: nothing of the text came onto the page
      expect(find('note-unlock-form')).not.toBeNull()
      expect(document.body.innerHTML).not.toContain('hidden words')
    })

    it('takes the pin and the colour off again', async () => {
      await (await getRepository()).updateNote(w.plain.id, { pinned: true, color: 'blue' })
      await openPage(w.plain.id)
      expect(get('note-pin').getAttribute('aria-label')).toBe('Unpin “Plain”')
      get('note-pin').click()
      await settle()
      get('note-color').click()
      await settle()
      expect(get('note-color-blue').getAttribute('aria-checked')).toBe('true')
      get('note-color-none').click()
      await settle()
      const note = await stored(w.plain.id)
      expect(note?.pinned).toBe(false)
      expect(note?.color).toBeNull()
      expect(
        document.querySelector<HTMLElement>('.note-page')!.style.getPropertyValue('--note-bg'),
      ).toBe('')
    })

    it('names each colour, in German too', async () => {
      i18n.global.locale.value = 'de'
      await openPage(w.plain.id)
      expect(get('note-pin').getAttribute('aria-label')).toBe('„Plain“ anheften')
      expect(get('note-color').getAttribute('aria-label')).toBe('Farbe der Notiz')
      get('note-color').click()
      await settle()
      expect(get('note-color-green').textContent).toContain('Grün')
      expect(get('note-color-none').textContent).toContain('Keine Farbe')
    })
  })

  describe('a note deleted while its page is open', () => {
    it('shows not found, and an encrypted note’s text is gone from the page', async () => {
      await openPage(w.vault.id)
      await unlock()
      const area = await edit()
      expect(area.value).toContain('hidden words')
      await (await getRepository()).deleteNote(w.vault.id)
      await useNotesStore().load()
      await settle()
      expect(get('note-not-found').textContent).toContain('does not exist')
      expect(document.body.innerHTML).not.toContain('hidden words')
      expect(textFields()).toEqual([])
    })

    it('shows not found for a normal note too', async () => {
      await openPage(w.plain.id)
      await (await getRepository()).deleteNote(w.plain.id)
      await useNotesStore().load()
      await settle()
      expect(find('note-not-found')).not.toBeNull()
      expect(document.body.innerHTML).not.toContain('Plain words')
    })
  })

  it('keeps the text off the page while the key is being made', async () => {
    const release = holdCipher()
    await openPage(w.vault.id)
    type(get<HTMLInputElement>('note-unlock'), PASSWORD)
    get('note-unlock-form').dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(() => expect(find('note-unlock-submit')?.textContent).toContain('Unlocking…'))
    expect(document.body.innerHTML).not.toContain('hidden words')
    release()
    await vi.waitFor(() => expect(find('md-view')).not.toBeNull())
  })
})
