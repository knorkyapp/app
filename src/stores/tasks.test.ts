// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { usePlanStore } from './plan'
import { readOnlyWorld } from '@/capabilities/testing/readOnlyWorld'

describe('tasksStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('loads tasks for a project and toggles done', async () => {
    const projects = useProjectsStore()
    await projects.create({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    const projectId = projects.items[0].id

    const tasks = useTasksStore()
    await tasks.create({ projectId, title: 'Build' })
    await tasks.load(projectId)
    expect(tasks.items).toHaveLength(1)

    await tasks.toggleDone(tasks.items[0].id, true)
    // default load hides done tasks
    await tasks.load(projectId)
    expect(tasks.items).toHaveLength(0)
  })

  it('loadAll fills the lookup map across projects (including done)', async () => {
    const projects = useProjectsStore()
    await projects.create({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    const projectId = projects.items[0].id

    const tasks = useTasksStore()
    await tasks.create({ projectId, title: 'Build' })
    await tasks.create({ projectId, title: 'Ship' })
    await tasks.toggleDone(tasks.items.find((t) => t.title === 'Ship')!.id, true)

    await tasks.loadAll()
    expect(tasks.lookup.size).toBe(2) // includes the done one
  })

  it('update renames a task (reflected in the lookup)', async () => {
    const projects = useProjectsStore()
    await projects.create({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    const projectId = projects.items[0].id

    const tasks = useTasksStore()
    await tasks.create({ projectId, title: 'Old name' })
    await tasks.loadAll()
    const t = [...tasks.lookup.values()][0]

    await tasks.update({ ...t, title: 'New name' }, t)
    expect([...tasks.lookup.values()][0].title).toBe('New name')
  })

  it('writes an edit the caller made, rather than treating it as its own baseline', async () => {
    const repo = await getRepository()
    const project = await repo.createProject({
      workspaceId: 'w1',
      name: 'Website',
      color: '#00ff00',
    })
    const created = await repo.createTask({ projectId: project.id, title: 'Foo' })
    const tasks = useTasksStore()
    await tasks.load(project.id)

    // exactly what TaskDetails.vue does: an already-edited copy, plus the row it
    // rendered from as the baseline
    await tasks.update({ ...created, notes: 'a note' }, created)

    const stored = (await repo.listTasks({ includeDone: true })).find((t) => t.id === created.id)!
    expect(stored.notes).toBe('a note')
  })

  it('loadTotals sums finished entry durations (seconds) per task', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const t = await repo.createTask({ projectId: p.id, title: 'T' })
    const e1 = await repo.startTimer(t.id, '', 'test-device')
    await repo.updateEntry(
      e1.id,
      {
        startTime: '2026-06-01T08:00:00.000Z',
        endTime: '2026-06-01T08:01:00.000Z',
        note: '',
      },
      { startTime: e1.startTime, endTime: e1.endTime, note: e1.note, taskId: e1.taskId },
    )
    const e2 = await repo.startTimer(t.id, '', 'test-device')
    await repo.updateEntry(
      e2.id,
      {
        startTime: '2026-06-01T09:00:00.000Z',
        endTime: '2026-06-01T09:02:00.000Z',
        note: '',
      },
      { startTime: e2.startTime, endTime: e2.endTime, note: e2.note, taskId: e2.taskId },
    )

    const tasks = useTasksStore()
    await tasks.loadTotals()
    expect(tasks.totals.get(t.id)).toBe(180) // 60s + 120s
    expect(tasks.lastWorked.get(t.id)).toBe('2026-06-01T09:00:00.000Z') // most recent start
  })

  it('reorder persists the new sortOrder', async () => {
    const projects = useProjectsStore()
    await projects.create({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const projectId = projects.items[0].id

    const tasks = useTasksStore()
    await tasks.create({ projectId, title: 'A' })
    await tasks.create({ projectId, title: 'B' })
    await tasks.loadAll()
    const a = [...tasks.lookup.values()].find((t) => t.title === 'A')!
    const b = [...tasks.lookup.values()].find((t) => t.title === 'B')!
    // new tasks land on top: B (created last) sorts above A
    expect(a.sortOrder).toBe(0)
    expect(b.sortOrder).toBe(-1)

    await tasks.reorder([b.id, a.id])
    expect(tasks.lookup.get(b.id)!.sortOrder).toBe(0)
    expect(tasks.lookup.get(a.id)!.sortOrder).toBe(1)
  })
  it('keeps groups one level deep: update re-points a chained parent at its root', async () => {
    const projects = useProjectsStore()
    await projects.create({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const projectId = projects.items[0].id
    const repo = await getRepository()

    const root = await repo.createTask({ projectId, title: 'Root' })
    const child = await repo.createTask({ projectId, title: 'Child' })
    const other = await repo.createTask({ projectId, title: 'Other' })
    await repo.updateTask({ ...child, parentId: root.id }, child) // legit one-level group

    const tasks = useTasksStore()
    await tasks.loadAll()
    // pointing `other` at a task that is itself a child must not form a chain
    await tasks.update({ ...other, parentId: child.id }, other)
    expect(tasks.lookup.get(other.id)!.parentId).toBe(root.id)
  })

  it('move onto a card inside a pre-existing deeper chain joins the true root', async () => {
    const projects = useProjectsStore()
    await projects.create({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const projectId = projects.items[0].id
    const repo = await getRepository()

    const root = await repo.createTask({ projectId, title: 'Root' })
    const mid = await repo.createTask({ projectId, title: 'Mid' })
    const leaf = await repo.createTask({ projectId, title: 'Leaf' })
    const stray = await repo.createTask({ projectId, title: 'Stray' })
    // simulate dirty data written outside the store: Root > Mid > Leaf
    await repo.updateTask({ ...mid, parentId: root.id }, mid)
    await repo.updateTask({ ...leaf, parentId: mid.id }, leaf)

    const tasks = useTasksStore()
    await tasks.loadAll()
    // the full root walk attaches Stray to Root — a one-hop resolution would
    // have nested it under Mid and grown the chain to four levels
    await tasks.move(stray.id, leaf.id, 'group')
    expect(tasks.lookup.get(stray.id)!.parentId).toBe(root.id)
  })

  describe("leaves other projects' tasks alone", () => {
    afterEach(() => vi.useRealTimers())

    async function twoProjects() {
      const world = await readOnlyWorld()
      const tasks = useTasksStore()
      // a second task in each project, so either list has an order to keep
      const second = await tasks.create({ projectId: world.editable.id, title: 'Second' })
      const other = await tasks.create({ projectId: world.readOnly.id, title: 'Other' })
      await tasks.loadAll()
      const orderOf = () =>
        [world.readOnlyTask.id, other.id].map((id) => tasks.lookup.get(id)!.sortOrder)
      return { ...world, second, other, orderOf }
    }

    it('when a task moves within its project', async () => {
      const { editableTask, second, orderOf, applyPlan } = await twoProjects()
      const before = orderOf()
      await applyPlan()
      const tasks = useTasksStore()

      await tasks.move(second.id, editableTask.id, 'before')

      expect(orderOf()).toEqual(before)
      expect(tasks.lookup.get(second.id)!.sortOrder).toBeLessThan(
        tasks.lookup.get(editableTask.id)!.sortOrder,
      )
    })

    it('when a task leaves its group', async () => {
      const { editableTask, second, orderOf, applyPlan } = await twoProjects()
      const tasks = useTasksStore()
      await tasks.move(second.id, editableTask.id, 'group')
      const before = orderOf()
      await applyPlan()

      await tasks.ungroup(second.id)

      expect(orderOf()).toEqual(before)
      expect(tasks.lookup.get(second.id)!.parentId).toBeNull()
    })

    it('when a reorder names a read-only task it does not move', async () => {
      const { readOnlyTask, applyPlan } = await twoProjects()
      await applyPlan()
      const tasks = useTasksStore()
      expect(tasks.lookup.get(readOnlyTask.id)!.sortOrder).toBe(0) // already first

      await expect(tasks.reorder([readOnlyTask.id])).resolves.toBeUndefined()
      expect(usePlanStore().upgradeFor).toBeNull()
    })
  })
})
