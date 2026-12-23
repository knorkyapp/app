import { describe, it, expect } from 'vitest'
import type { Clock, IdGen, Repository, SeedAgentWork } from './Repository'

/** A repository plus the seam that puts agent work in: the app never writes it. */
export type AgentWorkRepository = Repository & {
  seedAgentWork(rows: SeedAgentWork[]): Promise<void>
}

/** Agent work storage, run against both adapters: they must not drift apart. */
export function agentWorkContract(
  name: string,
  createRepo: (deps?: { clock?: Clock; ids?: IdGen }) => AgentWorkRepository,
): void {
  const work = (over: Partial<SeedAgentWork> & { id: string }): SeedAgentWork => ({
    agent: 'claude-code',
    sessionId: 's1',
    day: '2026-10-30',
    taskId: null,
    projectId: null,
    model: 'claude-opus-4',
    startedAt: '2026-10-30T08:00:00.000Z',
    lastAt: '2026-10-30T09:00:00.000Z',
    workMs: 60_000,
    turns: 3,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheWriteTokens: 40,
    ...over,
  })

  async function setup() {
    let n = 0
    const ids: IdGen = { next: () => `id-${++n}` }
    const repo = createRepo({ ids })
    const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
    const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#00ff00' })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    const other = await repo.createTask({ projectId: project.id, title: 'Other' })
    return { repo, taskId: task.id, otherId: other.id, projectId: project.id }
  }

  describe(`${name} — agent work`, () => {
    it('lists the days asked for, both ends included, by day then agent', async () => {
      const { repo } = await setup()
      await repo.seedAgentWork([
        work({ id: 'd31', day: '2026-10-31' }),
        work({ id: 'd29', day: '2026-10-29' }),
        work({ id: 'd30-codex', day: '2026-10-30', agent: 'codex' }),
        work({ id: 'd30-claude', day: '2026-10-30', agent: 'claude-code' }),
      ])
      const rows = await repo.listAgentWork('2026-10-30', '2026-10-31')
      expect(rows.map((r) => r.id)).toEqual(['d30-claude', 'd30-codex', 'd31'])
      expect(rows[0]).toEqual(work({ id: 'd30-claude' }))
    })

    it('leaves out a soft-deleted row', async () => {
      const { repo, taskId } = await setup()
      await repo.seedAgentWork([
        work({ id: 'kept', taskId }),
        work({ id: 'gone', taskId, deletedAt: '2026-10-30T10:00:00.000Z' }),
      ])
      expect((await repo.listAgentWork('2026-10-30', '2026-10-30')).map((r) => r.id)).toEqual([
        'kept',
      ])
      expect((await repo.listAgentWorkForTask(taskId)).map((r) => r.id)).toEqual(['kept'])
    })

    it('lists a task’s rows on any day, and only that task’s', async () => {
      const { repo, taskId, otherId } = await setup()
      await repo.seedAgentWork([
        work({ id: 'a', taskId, day: '2026-10-29' }),
        work({ id: 'b', taskId, day: '2026-10-31' }),
        work({ id: 'c', taskId: otherId }),
        work({ id: 'd', taskId: null }),
      ])
      expect((await repo.listAgentWorkForTask(taskId)).map((r) => r.id)).toEqual(['a', 'b'])
    })

    it('leaves a row with no time and no turn yet out of the lists', async () => {
      const { repo, taskId } = await setup()
      await repo.seedAgentWork([
        work({ id: 'begun', taskId, workMs: 0, turns: 0 }),
        work({ id: 'done', taskId }),
      ])
      expect((await repo.listAgentWork('2026-10-30', '2026-10-30')).map((r) => r.id)).toEqual([
        'done',
      ])
      expect((await repo.listAgentWorkForTask(taskId)).map((r) => r.id)).toEqual(['done'])
    })

    it('names the agents at work on a task now, each once', async () => {
      const { repo, taskId, otherId } = await setup()
      const now = '2026-10-30T10:00:00.000Z'
      const soon = '2026-10-30T10:04:00.000Z'
      const later = '2026-10-30T10:09:00.000Z'
      await repo.seedAgentWork([
        // a first turn: nothing counted yet, and at work all the same
        work({ id: 'a', taskId, workMs: 0, turns: 0, workingUntil: later }),
        work({ id: 'b', taskId, workingUntil: soon }), // a second session
        work({ id: 'c', taskId, agent: 'codex', workingUntil: soon }),
        work({ id: 'over', taskId: otherId, workingUntil: now }),
        work({ id: 'ended', taskId: otherId }),
        work({ id: 'no-task', workingUntil: later }),
        work({ id: 'gone', taskId: otherId, workingUntil: later, deletedAt: now }),
      ])
      expect(await repo.listAgentsAtWork(now)).toEqual([
        { taskId, agent: 'claude-code', workingUntil: later },
        { taskId, agent: 'codex', workingUntil: soon },
      ])
    })

    it('removes a task’s rows when the task is deleted for good', async () => {
      const { repo, taskId, otherId } = await setup()
      await repo.seedAgentWork([work({ id: 'a', taskId }), work({ id: 'c', taskId: otherId })])
      await repo.deleteTask(taskId)
      expect((await repo.listAgentWork('2026-10-01', '2026-10-31')).map((r) => r.id)).toEqual(['c'])
      expect(await repo.listAgentWorkForTask(taskId)).toEqual([])
    })
  })
}
