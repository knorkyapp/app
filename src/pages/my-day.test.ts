import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useViewStore } from '@/stores/view'
import { localDay } from '@/utils/dueDate'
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

async function mountPage() {
  const { home } = await seed()
  useViewStore().selectWorkspace(home.id)
  const wrapper = mount(MyDay, { global: { stubs: { TaskDrawer: true } } })
  await flushPromises()
  return wrapper
}

const titles = (w: ReturnType<typeof mount>, list: string) =>
  w.findAll(`[data-test="${list}"] [data-test="my-day-open"]`).map((b) => b.text())

describe('My Day page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it("lists today's picks and suggestions from the selected workspace only", async () => {
    const w = await mountPage()
    expect(w.text()).toContain('Tasks in Home')
    expect(titles(w, 'my-day-picks')).toEqual(['Picked today'])
    expect(titles(w, 'my-day-suggestions')).toEqual(['Left from yesterday', 'Due today'])
    const reasons = w.findAll('[data-test="my-day-suggestions"] [data-test="my-day-reason"]')
    expect(reasons.map((r) => r.text())).toEqual([
      expect.stringMatching(/^Left from /),
      'Due today',
    ])
  })

  it('moves a suggestion onto My Day with its sun', async () => {
    const w = await mountPage()
    const row = w
      .findAll('[data-test="my-day-suggestions"] [data-test="my-day-row"]')
      .find((r) => r.text().includes('Due today'))!
    const sun = row.get('[data-test="my-day-sun"]')
    expect(sun.attributes('aria-label')).toBe('Add Due today to My Day')
    await sun.trigger('click')
    await flushPromises()
    expect(titles(w, 'my-day-picks')).toEqual(['Due today', 'Picked today'])
    expect(titles(w, 'my-day-suggestions')).toEqual(['Left from yesterday'])
  })

  it('shows the starred and the dated tasks on their tabs', async () => {
    const w = await mountPage()
    await w.get('[data-test="my-day-tab-important"]').trigger('mousedown', { button: 0 })
    await flushPromises()
    expect(titles(w, 'my-day-important')).toEqual(['Starred'])
    await w.get('[data-test="my-day-tab-due"]').trigger('mousedown', { button: 0 })
    await flushPromises()
    expect(titles(w, 'my-day-due')).toEqual(['Due today'])
  })

  it('ticks a pick off and keeps it on the day, crossed out', async () => {
    const w = await mountPage()
    await w.get('[data-test="my-day-picks"] [data-test="my-day-done"]').trigger('click')
    await flushPromises()
    const row = w.get('[data-test="my-day-picks"] [data-test="my-day-row"]')
    expect(row.classes()).toContain('done')
  })
})
