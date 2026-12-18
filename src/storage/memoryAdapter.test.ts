// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from './memoryAdapter'
import type { Clock, IdGen } from './Repository'
import { repositoryContract } from './repository.contract'
import { breaksContract } from './breaks.contract'
import { workingDaysContract } from './workingDays.contract'
import { taskFieldsContract } from './taskFields.contract'
import { agentWorkContract } from './agentWork.contract'
import { dashboardWidgetsContract } from './dashboardWidgets.contract'
import { notesContract } from './notes.contract'

repositoryContract('memoryAdapter', createMemoryAdapter)
breaksContract('memoryAdapter', createMemoryAdapter)
workingDaysContract('memoryAdapter', createMemoryAdapter)
taskFieldsContract('memoryAdapter', createMemoryAdapter)
agentWorkContract('memoryAdapter', createMemoryAdapter)
dashboardWidgetsContract('memoryAdapter', createMemoryAdapter)
notesContract('memoryAdapter', createMemoryAdapter)

/** Deterministic seams. */
function fixtures() {
  let t = Date.parse('2026-06-04T08:00:00.000Z')
  const clock: Clock = { nowIso: () => new Date(t).toISOString() }
  let n = 0
  const ids: IdGen = { next: () => `id-${++n}` }
  return { repo: createMemoryAdapter({ clock, ids }), tick: () => (t += 60_000) }
}

/** A workspace + project + task ready to use. */
async function setup() {
  const { repo, tick } = fixtures()
  const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
  const p = await repo.createProject({ workspaceId: ws.id, name: 'Website', color: '#00ff00' })
  const task = await repo.createTask({ projectId: p.id, title: 'Build' })
  return { repo, tick, taskId: task.id, workspaceId: ws.id }
}

// The memory adapter's own reset. The SQL adapter leaves resets to the host
// (see `Maintenance` in sql/sqlAdapter.ts), so this is not part of the contract.
describe('memoryAdapter — rebuildDatabase', () => {
  it('clears all data', async () => {
    const { repo, taskId } = await setup()
    await repo.startTimer(taskId, 'a', 'test-device')
    expect(await repo.listAllWorkspaces()).toHaveLength(1)
    expect(await repo.listAllProjects()).toHaveLength(1)
    expect(await repo.getRunningEntries()).toHaveLength(1)

    await repo.rebuildDatabase()

    expect(await repo.listAllWorkspaces()).toHaveLength(0)
    expect(await repo.listAllClients()).toHaveLength(0)
    expect(await repo.listAllProjects()).toHaveLength(0)
    expect(await repo.listTasks({ includeDone: true })).toHaveLength(0)
    expect(await repo.getRunningEntries()).toHaveLength(0)
  })
})

// Numbers are assigned by the server only; the memory adapter never assigns
// one, but carries one it holds and clears it when the task changes project.
describe('memoryAdapter — task numbers', () => {
  it('a new task has no number', async () => {
    const { repo } = await setup()
    const [task] = await repo.listTasks({ includeDone: true })
    expect(task!.number ?? null).toBeNull()
  })

  it('moving a task to another project clears its number', async () => {
    const { repo, workspaceId } = await setup()
    const project = await repo.createProject({ workspaceId, name: 'Home', color: '#00ff00' })
    const other = await repo.createProject({ workspaceId, name: 'Other', color: '#0000ff' })
    // No client can set a number, so write it on the stored task the way a
    // synced row would hold it (createTask hands back the stored object).
    const stored = await repo.createTask({ projectId: project.id, title: 'Numbered' })
    stored.number = 7
    const loaded = { ...stored }

    const kept = await repo.updateTask({ ...loaded, notes: 'x' }, loaded)
    expect(kept.number).toBe(7)

    const moved = await repo.updateTask({ ...kept, projectId: other.id }, kept)
    expect(moved.number ?? null).toBeNull()
  })
})
