import { describe, it, expect, vi } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { syncIssueStatuses, type CheckedAtStore, type StatusSources } from './statusSync'
import { IssueApiError } from './types'

async function seed() {
  const repo = createMemoryAdapter()
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await repo.createClient({ name: 'C', color: '#000000', workspaceId: ws.id })
  const project = (name: string) =>
    repo.createProject({ name, color: '#000000', clientId: client.id, workspaceId: ws.id })
  const inView = await project('In view')
  const elsewhere = await project('Elsewhere')
  const linear = (projectId: string, externalId: string) =>
    repo.createTaskFromIssue(
      { projectId, title: externalId },
      {
        source: 'linear',
        externalId,
        identifier: externalId,
        url: `https://linear.app/x/${externalId}`,
      },
    )
  const github = (projectId: string, externalId: string) =>
    repo.createTaskFromIssue(
      { projectId, title: externalId },
      { source: 'github', externalId, identifier: externalId, url: 'https://github.com/x' },
    )
  return { repo, inView, elsewhere, linear, github }
}

function memoryCheckedAt(initial: Record<string, string> = {}) {
  const store = { value: { ...initial } }
  const checkedAt: CheckedAtStore = {
    load: async () => ({ ...store.value }),
    save: async (v) => {
      store.value = v
    },
  }
  return { store, checkedAt }
}

const NOW = new Date('2026-10-15T12:00:00.000Z')

describe('syncIssueStatuses', () => {
  it('asks only about the open tasks of the projects in view', async () => {
    const { repo, inView, elsewhere, linear } = await seed()
    await linear(inView.id, 'open-here')
    const done = await linear(inView.id, 'done-here')
    await repo.setTaskDone(done.id, true)
    await linear(elsewhere.id, 'open-elsewhere')
    const asked: string[][] = []
    const sources: StatusSources = {
      linear: async (ids) => {
        asked.push(ids)
        return ids.map((externalId) => ({ externalId, status: 'done', statusName: 'Done' }))
      },
      github: null,
    }

    const { changes } = await syncIssueStatuses({
      repo,
      projectIds: [inView.id],
      sources,
      checkedAt: memoryCheckedAt().checkedAt,
      now: () => NOW,
    })

    expect(asked).toEqual([['open-here']])
    expect(changes.map((c) => c.link.externalId)).toEqual(['open-here'])
  })

  it('leaves a tracker switched off alone, and asks nothing with nothing in view', async () => {
    const { repo, inView, linear } = await seed()
    await linear(inView.id, 'a')
    const linearSource = vi.fn(async () => [])
    const input = {
      repo,
      sources: { linear: null, github: null },
      checkedAt: memoryCheckedAt().checkedAt,
      now: () => NOW,
    }
    expect((await syncIssueStatuses({ ...input, projectIds: [inView.id] })).changes).toEqual([])
    await syncIssueStatuses({
      ...input,
      projectIds: [],
      sources: { linear: linearSource, github: null },
    })
    expect(linearSource).not.toHaveBeenCalled()
  })

  it('carries the GitHub pages Linear attached over to the task, when asked to', async () => {
    const { repo, inView, linear } = await seed()
    const task = await linear(inView.id, 'lin-1')
    const sources: StatusSources = {
      linear: async (ids) =>
        ids.map((externalId) => ({
          externalId,
          status: 'inProgress',
          statusName: 'In Progress',
          attachedUrls: ['https://github.com/acme/web/pull/51'],
        })),
      github: null,
    }
    const input = {
      repo,
      projectIds: [inView.id],
      sources,
      checkedAt: memoryCheckedAt().checkedAt,
      now: () => NOW,
    }

    // not asked to: the states only
    expect((await syncIssueStatuses(input)).linked).toEqual([])
    expect((await repo.listTaskLinks()).filter((l) => l.source === 'github')).toEqual([])

    const saved: string[][] = []
    const { linked } = await syncIssueStatuses({
      ...input,
      carried: { load: async () => [], save: async (v) => void saved.push(v) },
    })
    expect(linked.map((l) => [l.taskId, l.externalId])).toEqual([[task.id, 'acme/web#51']])
    expect(saved).toEqual([['lin-1>acme/web#51']])
  })

  it('stores one tracker’s answers when the other fails', async () => {
    const { repo, inView, linear, github } = await seed()
    await linear(inView.id, 'a')
    await github(inView.id, 'acme/web#1')
    const refused = new IssueApiError('auth', 'no')

    const outcome = await syncIssueStatuses({
      repo,
      projectIds: [inView.id],
      sources: {
        linear: async () => {
          throw refused
        },
        github: async () => ({
          reports: [{ externalId: 'acme/web#1', status: 'done', statusName: 'merged' }],
          checked: ['acme/web#1'],
        }),
      },
      checkedAt: memoryCheckedAt().checkedAt,
      now: () => NOW,
    })

    expect(outcome.failures).toEqual({ linear: refused })
    expect(outcome.changes.map((c) => c.link.externalId)).toEqual(['acme/web#1'])
  })

  it('moves the GitHub window on for what was answered, and asks about an issue linked since by itself', async () => {
    const { repo, inView, github } = await seed()
    await github(inView.id, 'acme/web#1')
    await github(inView.id, 'acme/web#2')
    const linkedAt = (await repo.getTaskLinkByExternal('github', 'acme/web#2'))!.linkedAt
    const after = new Date(Date.parse(linkedAt) + 60_000).toISOString()
    const { store, checkedAt } = memoryCheckedAt({
      // checked before this link was made: an earlier link of the same issue
      'acme/web#1': '2000-01-01T00:00:00.000Z',
      'acme/web#2': after,
      'acme/web#99': 'unlinked since',
    })
    const queries: unknown[] = []

    await syncIssueStatuses({
      repo,
      projectIds: [inView.id],
      sources: {
        linear: null,
        github: async (q) => {
          queries.push(...q)
          return { reports: [], checked: ['acme/web#2'] }
        },
      },
      checkedAt,
      now: () => NOW,
    })

    expect(queries).toEqual([
      // the link is newer than the check: what it says is about another link
      { externalId: 'acme/web#1', checkedAt: null },
      { externalId: 'acme/web#2', checkedAt: after },
    ])
    expect(store.value).toEqual({
      'acme/web#1': '2000-01-01T00:00:00.000Z',
      'acme/web#2': NOW.toISOString(),
    })
  })

  it('stores what GitHub answered before it failed, and reports the failure', async () => {
    const { repo, inView, github } = await seed()
    await github(inView.id, 'acme/web#1')
    const { store, checkedAt } = memoryCheckedAt()
    const error = new IssueApiError('rateLimit', 'slow down', 60)

    const outcome = await syncIssueStatuses({
      repo,
      projectIds: [inView.id],
      sources: {
        linear: null,
        github: async () => ({
          reports: [{ externalId: 'acme/web#1', status: 'done', statusName: 'closed' }],
          checked: ['acme/web#1'],
          error,
        }),
      },
      checkedAt,
      now: () => NOW,
    })

    expect(outcome.failures.github).toBe(error)
    expect(outcome.changes.map((c) => c.link.externalId)).toEqual(['acme/web#1'])
    expect(store.value).toEqual({ 'acme/web#1': NOW.toISOString() })
  })
})
