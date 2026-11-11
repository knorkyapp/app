import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useUiStore } from '@/stores/ui'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useToastsStore } from '@/stores/toasts'
import { useViewStore } from '@/stores/view'
import type { PaletteItem } from '@/palette/items'
import { usePaletteActions } from './usePaletteActions'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings', component: { template: '<div />' } },
    { path: '/task/:id/edit', component: { template: '<div />' } },
  ],
})

function setup(pinia: Pinia) {
  let actions!: ReturnType<typeof usePaletteActions>
  const Harness = defineComponent({
    setup() {
      actions = usePaletteActions()
      return () => h('div')
    },
  })
  mount(Harness, { global: { plugins: [pinia, router] } })
  return actions
}

function taskItem(id: string, over: Partial<Extract<PaletteItem, { kind: 'task' }>> = {}) {
  return {
    kind: 'task',
    id,
    title: 'T',
    done: false,
    timed: true,
    context: '',
    issue: null,
    ...over,
  } as PaletteItem
}

describe('usePaletteActions', () => {
  let pinia: Pinia
  let clientId: string
  let projectId: string
  let looseProjectId: string
  let taskId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    clientId = (await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })).id
    projectId = (
      await repo.createProject({ name: 'Website', color: '#00ff00', clientId, workspaceId: 'w1' })
    ).id
    looseProjectId = (
      await repo.createProject({
        name: 'Garden',
        color: '#0000ff',
        clientId: null,
        workspaceId: 'w1',
      })
    ).id
    taskId = (await repo.createTask({ projectId, title: 'Build login page' })).id
    await Promise.all([useTasksStore().loadAll(), useProjectsStore().loadAll()])
    await router.push('/settings')
    await router.isReady()
    useUiStore().openSearch()
  })
  afterEach(() => __setRepository(null))

  it('primary on a timed open task starts its timer and closes the palette', async () => {
    const actions = setup(pinia)
    await actions.primary(taskItem(taskId))
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(useUiStore().searchOpen).toBe(false)
  })

  it('a failed start leaves a translated toast and the palette open', async () => {
    const actions = setup(pinia)
    vi.spyOn(useTimerStore(), 'start').mockRejectedValue(new Error('disk full'))
    await expect(actions.primary(taskItem(taskId))).resolves.toBeUndefined()
    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'Could not start the timer: disk full',
    ])
    expect(useUiStore().searchOpen).toBe(true)
  })

  it('starts a task once, however often Enter comes while the start is under way', async () => {
    const actions = setup(pinia)
    let finish!: () => void
    const start = vi
      .spyOn(useTimerStore(), 'start')
      .mockImplementation(() => new Promise((resolve) => (finish = () => resolve({} as never))))
    const first = actions.primary(taskItem(taskId))
    const second = actions.primary(taskItem(taskId))
    const third = actions.secondary(taskItem(taskId)) // nor opens it meanwhile
    await second
    await third
    expect(start).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/settings')
    finish()
    await first
    // once it is done, the palette acts again
    await actions.secondary(taskItem(taskId))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${taskId}/edit`)
  })

  it('secondary on a task opens it, its client and project selected', async () => {
    const actions = setup(pinia)
    await actions.secondary(taskItem(taskId))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${taskId}/edit`)
    expect(useViewStore().selectedClientId).toBe(clientId)
    expect(useViewStore().selectedProjectId).toBe(projectId)
    expect(useTimerStore().runningEntries).toHaveLength(0)
    expect(useUiStore().searchOpen).toBe(false)
  })

  it('primary on a done or untimed task opens it', async () => {
    const actions = setup(pinia)
    await actions.primary(taskItem(taskId, { done: true }))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${taskId}/edit`)
    await router.push('/settings')
    await actions.primary(taskItem(taskId, { timed: false }))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${taskId}/edit`)
    expect(useTimerStore().runningEntries).toHaveLength(0)
  })

  it('a project opens on the task list, under its client', async () => {
    const actions = setup(pinia)
    await actions.primary({ kind: 'project', id: projectId, name: 'Website', clientId, color: '' })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedClientId).toBe(clientId)
    expect(useViewStore().selectedProjectId).toBe(projectId)
    expect(useUiStore().searchOpen).toBe(false)
  })

  it('a project without a client opens as a loose project', async () => {
    const actions = setup(pinia)
    const item: PaletteItem = {
      kind: 'project',
      id: looseProjectId,
      name: 'Garden',
      clientId: null,
      color: '',
    }
    await actions.primary(item)
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedLooseProjectId).toBe(looseProjectId)
  })

  it('a client opens on the task list', async () => {
    const actions = setup(pinia)
    await actions.secondary({ kind: 'client', id: clientId, name: 'Acme' })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedClientId).toBe(clientId)
  })

  it('a command closes the palette, then runs', async () => {
    const actions = setup(pinia)
    await actions.primary({ kind: 'command', id: 'shortcuts.show', label: '', keys: null })
    const ui = useUiStore()
    expect(ui.searchOpen).toBe(false)
    expect(ui.shortcutsOpen).toBe(true)
  })
})
