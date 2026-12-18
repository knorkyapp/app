import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useUiStore } from '@/stores/ui'
import { useNotesStore } from '@/stores/notes'
import { settle } from '@/components/ui/dialogTesting'
import NotesPage from '@/pages/notes/index.vue'
import NotesPanel from './NotesPanel.vue'

vi.mock('@/composables/useBreadcrumbs', () => ({ useBreadcrumbs: () => {} }))

const stub = { template: '<div />' }
let router: Router
let wrapper: VueWrapper | null = null

async function seed() {
  const repo = await getRepository()
  const work = await repo.createWorkspace({ name: 'Work', color: '#0000ff' })
  await repo.createNote({
    workspaceId: work.id,
    clientId: null,
    projectId: null,
    type: 'normal',
    title: 'Kickoff call',
    body: 'We agreed on the budget.',
    noteDate: '2026-12-17',
  } as Parameters<typeof repo.createNote>[0])
}

async function mountAt(path: string, component: Parameters<typeof mount>[0] = NotesPanel) {
  await seed()
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: stub },
      { path: '/notes', component: stub },
      { path: '/notes/:id', component: stub },
    ],
  })
  await router.push(path)
  await router.isReady()
  wrapper = mount(component, { attachTo: document.body, global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

const modals = () => document.querySelectorAll('[data-test="new-note-modal"]').length

describe('NotesPanel', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  it('lists the notes, each card opening its note with the panel kept open', async () => {
    const w = await mountAt('/?panel=notes')
    const card = w.get('[data-test="note-card"]')
    expect(card.text()).toContain('Kickoff call')
    expect(card.attributes('href')).toMatch(/^\/notes\/[^?]+\?panel=notes$/)
  })

  it('makes a note in a dialog of its own and opens it beside the panel', async () => {
    const w = await mountAt('/?panel=notes')
    await w.get('[data-test="notes-new"]').trigger('click')
    await settle()
    expect(modals()).toBe(1)
    expect(useUiStore().newNoteOpen).toBe(false)

    const title = document.querySelector<HTMLInputElement>('[data-test="note-title"]')!
    title.value = 'Fresh'
    title.dispatchEvent(new Event('input'))
    document.querySelector<HTMLButtonElement>('[data-test="note-create"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toMatch(/^\/notes\/.+/))

    const [made] = useNotesStore().items.filter((n) => n.title === 'Fresh')
    expect(router.currentRoute.value.path).toBe(`/notes/${made.id}`)
    expect(router.currentRoute.value.query).toEqual({ panel: 'notes' })
    expect(modals()).toBe(0)
  })

  it('opens one new-note dialog, not two, when the notes page is open beside it', async () => {
    const both = defineComponent({ render: () => [h(NotesPage), h(NotesPanel)] })
    await mountAt('/notes?panel=notes', both)
    useUiStore().openNewNote()
    await settle()
    expect(modals()).toBe(1)
  })
})
