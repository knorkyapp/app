import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { announcements } from '@/a11y/announcer'
import { useNotesStore } from '@/stores/notes'
import { defaultProjectId } from '@/domain/defaultProject'
import { dropPendingBodies, handOverNoteKey } from '@/notes/pendingBodies'
import { createNoteKey } from '@/notes/crypto/noteCipher'
import { seal } from '@/notes/testing/fakeNoteCipher'
import { setVisibility } from '@/notes/testing/noteHarness'
import { settle } from '@/components/ui/dialogTesting'
import NotePage from './[id].vue'

// "To-do from this line" on the note page: the line becomes a to-do that
// remembers its note.
vi.mock('@/composables/useBreadcrumbs', () => ({ useBreadcrumbs: () => {} }))
vi.mock('@/notes/crypto/noteCipher', async (original) => {
  const fake = await import('@/notes/testing/fakeNoteCipher')
  return {
    ...(await original<typeof import('@/notes/crypto/noteCipher')>()),
    createNoteKey: fake.createNoteKey,
    encryptNote: fake.encryptNote,
    openNote: fake.openNote,
  }
})

const PASSWORD = 'correct horse'
const stub = { template: '<div />' }
const TEXT = 'Meeting notes\n- [ ] Call **Anna**\nprivate last line'

async function seed() {
  const repo = await getRepository()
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
      workspaceId: work.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'Plain',
      body: TEXT,
      noteDate: '2026-12-17',
      ...over,
    } as Parameters<typeof repo.createNote>[0])
  return { repo, work, acme, site, add }
}
type World = Awaited<ReturnType<typeof seed>>

let mounted: ReturnType<typeof mount> | null = null
async function openPage(id: string) {
  const router = createRouter({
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

/** Open the editor with the caret at `at`, as a click and a key would leave it. */
async function edit(at: number) {
  get('md-view').click()
  await settle()
  const area = get<HTMLTextAreaElement>('md-input')
  area.setSelectionRange(at, at)
  area.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true }))
  await flushPromises()
  return area
}

describe('To-do from this line', () => {
  let w: World
  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    setVisibility('visible')
    w = await seed()
  })
  afterEach(() => {
    mounted?.unmount()
    mounted = null
    dropPendingBodies()
    document.body.innerHTML = ''
    i18n.global.locale.value = 'en'
  })

  it('makes a to-do of the line, in the note’s project, that remembers the note', async () => {
    const note = await w.add({ projectId: w.site.id })
    await openPage(note.id)
    await edit(TEXT.indexOf('Anna'))
    get('md-tool-todo').click()
    await settle()

    // the dialog starts with the line as the title, a to-do, in the note's place
    expect(get<HTMLTextAreaElement>('task-title-input').value).toBe('Call **Anna**')
    // the dialog always closes after a create: no "Create more" switch
    expect(find('task-create-more')).toBeNull()
    expect(get('task-project').textContent).toContain('Website')
    expect(get('task-client').textContent).toContain('ACME')
    get('task-create').click()
    await vi.waitFor(async () =>
      expect(await w.repo.listTasks({ includeDone: true })).toHaveLength(1),
    )

    const [task] = await w.repo.listTasks({ includeDone: true })
    expect(task).toMatchObject({
      title: 'Call **Anna**',
      taskType: 'todo',
      noteId: note.id,
      projectId: w.site.id,
    })
    // nothing else of the text went along
    expect(JSON.stringify(task)).not.toContain('private last line')
    expect(JSON.stringify(task)).not.toContain('Meeting notes')
    await vi.waitFor(() =>
      expect(announcements.value.polite).toBe('To-do “Call **Anna**” created.'),
    )
    // the dialog is gone, the note is as it was
    await settle()
    expect(find('task-modal')).toBeNull()
    expect((await w.repo.listNotes())[0]!.body).toBe(TEXT)
  })

  it('puts the to-do of a client’s note among that client’s tasks without a project', async () => {
    const note = await w.add({ clientId: w.acme.id })
    await openPage(note.id)
    await edit(TEXT.indexOf('Anna'))
    get('md-tool-todo').click()
    await settle()
    get('task-create').click()
    await vi.waitFor(async () =>
      expect(await w.repo.listTasks({ includeDone: true })).toHaveLength(1),
    )
    const [task] = await w.repo.listTasks({ includeDone: true })
    expect(task).toMatchObject({
      projectId: defaultProjectId(w.acme.id),
      taskType: 'todo',
      noteId: note.id,
    })
  })

  it('keeps the dialog and the note when the task cannot be made', async () => {
    const note = await w.add({ projectId: w.site.id })
    await openPage(note.id)
    await edit(TEXT.indexOf('Anna'))
    get('md-tool-todo').click()
    await settle()
    vi.spyOn(w.repo, 'createTask').mockRejectedValue(new Error('no'))
    get('task-create').click()
    await settle()
    expect(find('task-modal')).not.toBeNull()
    expect(await w.repo.listTasks({ includeDone: true })).toHaveLength(0)
  })

  it('is disabled on an empty line', async () => {
    const note = await w.add({ body: 'one\n\ntwo' })
    await openPage(note.id)
    await edit(4)
    expect(get<HTMLButtonElement>('md-tool-todo').disabled).toBe(true)
    get('md-tool-todo').click()
    await settle()
    expect(find('task-modal')).toBeNull()
  })

  it('is not offered for an encrypted note, nor does its key press do anything', async () => {
    const vault = await w.add({
      type: 'encrypted',
      title: 'Vault',
      body: seal(PASSWORD, 'hidden words\nsecond'),
    })
    await useNotesStore().load()
    handOverNoteKey(vault.id, await createNoteKey(PASSWORD))
    await openPage(vault.id)
    await settle()
    // a note just made opens with its own key and an empty text
    get('md-empty').click()
    await settle()
    expect(find('md-tool-todo')).toBeNull()
    const area = get<HTMLTextAreaElement>('md-input')
    area.value = 'a secret line'
    area.dispatchEvent(new Event('input', { bubbles: true }))
    area.setSelectionRange(3, 3)
    area.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    await settle()
    expect(find('task-modal')).toBeNull()
  })
})
