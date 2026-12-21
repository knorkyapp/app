import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useViewStore } from '@/stores/view'
import { useToastsStore } from '@/stores/toasts'
import { useTasksStore } from '@/stores/tasks'
import { localDay } from '@/utils/dueDate'
import { DONE_FOLD_MS, DONE_HOLD_MS } from '@/utils/doneTransition'
import { testRouter } from '@/components/ui/routerTesting'
import MyDay from './my-day.vue'

vi.mock('@/composables/useBreadcrumbs', () => ({ useBreadcrumbs: () => {} }))

const TODAY = localDay()
const YESTERDAY = localDay(new Date(Date.now() - 86_400_000))

/** Two workspaces; the first holds the tasks the page is about. */
async function seed() {
  const repo = await getRepository()
  const home = await repo.createWorkspace({ name: 'Home', color: '#00ff00' })
  const work = await repo.createWorkspace({ name: 'Work', color: '#0000ff' })
  const p = await repo.createProject({ workspaceId: home.id, name: 'Errands', color: '#00ff00' })
  const q = await repo.createProject({ workspaceId: work.id, name: 'Office', color: '#0000ff' })
  const add = async (title: string, over: Record<string, unknown> = {}, projectId = p.id) => {
    const t = await repo.createTask({ projectId, title, taskType: 'todo' })
    return repo.updateTask({ ...t, ...over }, t)
  }
  await add('Picked today', { myDay: TODAY })
  await add('Left from yesterday', { myDay: YESTERDAY })
  await add('Due today', { dueDate: TODAY })
  await add('Starred', { starred: true })
  await add('Plain')
  await add('Other workspace', { myDay: TODAY, starred: true }, q.id)
  return { home }
}

let router = testRouter()

async function mountPage() {
  const { home } = await seed()
  useViewStore().selectWorkspace(home.id)
  router = testRouter()
  await router.push('/my-day')
  const wrapper = mount(MyDay, {
    attachTo: document.body,
    global: { stubs: { TaskDrawer: true }, plugins: [router] },
  })
  await flushPromises()
  return wrapper
}

const titles = (w: ReturnType<typeof mount>, list: string) =>
  w.findAll(`[data-test="${list}"] [data-test="task-title"]`).map((b) => b.text())

const cardOf = (w: ReturnType<typeof mount>, list: string, title: string) =>
  w
    .findAll(`[data-test="${list}"] [data-test="task-card"]`)
    .find((c) => c.get('[data-test="task-title"]').text() === title)!

describe('My Day page', () => {
  let wrapper: ReturnType<typeof mount> | null = null
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.useRealTimers()
  })

  it("lists today's picks and suggestions from the selected workspace only", async () => {
    const w = (wrapper = await mountPage())
    expect(w.text()).toContain('Tasks in Home')
    expect(titles(w, 'my-day-picks')).toEqual(['Picked today'])
    expect(titles(w, 'my-day-suggestions')).toEqual(['Left from yesterday', 'Due today'])
  })

  it('names each task’s project, and why a suggestion is offered', async () => {
    const w = (wrapper = await mountPage())
    const pick = cardOf(w, 'my-day-picks', 'Picked today')
    expect(pick.get('[data-test="task-context"]').text()).toBe('Errands')
    const contexts = w
      .findAll('[data-test="my-day-suggestions"] [data-test="task-context"]')
      .map((c) => c.text())
    // a due task's badge already says why: no reason twice
    expect(contexts).toEqual([expect.stringMatching(/^Left from .+ · Errands$/), 'Errands'])
  })

  it('uses the task card, with the done tick as the last thing on the right', async () => {
    const w = (wrapper = await mountPage())
    const row = cardOf(w, 'my-day-picks', 'Picked today').get('.card-row')
    const buttons = row.findAll('button')
    expect(buttons.at(-1)!.attributes('data-test')).toBe('done')
    expect(buttons.at(-2)!.attributes('data-test')).toBe('my-day-sun')
    // a to-do leads with its star, as on the tasks page
    expect(row.find('[data-test="task-star"]').exists()).toBe(true)
  })

  it('moves a suggestion onto My Day with its sun', async () => {
    const w = (wrapper = await mountPage())
    const sun = cardOf(w, 'my-day-suggestions', 'Due today').get('[data-test="my-day-sun"]')
    expect(sun.attributes('aria-label')).toBe('Add Due today to My Day')
    await sun.trigger('click')
    await flushPromises()
    expect(titles(w, 'my-day-picks')).toEqual(['Due today', 'Picked today'])
    expect(titles(w, 'my-day-suggestions')).toEqual(['Left from yesterday'])
  })

  it('shows the starred and the dated tasks on their tabs', async () => {
    const w = (wrapper = await mountPage())
    await w.get('[data-test="my-day-tab-important"]').trigger('mousedown', { button: 0 })
    await flushPromises()
    expect(titles(w, 'my-day-important')).toEqual(['Starred'])
    await w.get('[data-test="my-day-tab-due"]').trigger('mousedown', { button: 0 })
    await flushPromises()
    expect(titles(w, 'my-day-due')).toEqual(['Due today'])
  })

  it('keeps the tab in the address, so Back shows the tab before', async () => {
    const w = (wrapper = await mountPage())
    await w.get('[data-test="my-day-tab-important"]').trigger('mousedown', { button: 0 })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/my-day?tab=important')
    await w.get('[data-test="my-day-tab-due"]').trigger('mousedown', { button: 0 })
    await flushPromises()
    router.back()
    await flushPromises()
    expect(w.get('[data-test="my-day-tab-important"]').attributes('data-state')).toBe('active')
    router.back()
    await flushPromises()
    expect(w.get('[data-test="my-day-tab-day"]').attributes('data-state')).toBe('active')
  })

  it('ticks a pick off, keeps it on the day crossed out, and offers Undo', async () => {
    const w = (wrapper = await mountPage())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await cardOf(w, 'my-day-picks', 'Picked today').get('[data-test="done"]').trigger('click')
    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS + DONE_FOLD_MS)
    await flushPromises()

    const card = cardOf(w, 'my-day-picks', 'Picked today')
    expect(card.classes()).toContain('done')
    const toasts = useToastsStore()
    const toast = toasts.items.at(-1)!
    expect(toast.message).toContain('Picked today')
    expect(toast.actionLabel).toBe('Undo')

    toasts.runAction(toast.id)
    await flushPromises()
    const task = [...useTasksStore().lookup.values()].find((t) => t.title === 'Picked today')!
    expect(task.done).toBe(false)
    expect(cardOf(w, 'my-day-picks', 'Picked today').classes()).not.toContain('done')
  })
})
