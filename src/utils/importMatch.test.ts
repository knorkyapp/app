// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { loadImportMatch } from './importMatch'

const issue = { source: 'linear' as const, externalId: 'uuid-1' }

async function seed() {
  const repo = createMemoryAdapter()
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await repo.createClient({ name: 'C', color: '#000000', workspaceId: ws.id })
  const project = await repo.createProject({
    name: 'P',
    color: '#000000',
    clientId: client.id,
    workspaceId: ws.id,
  })
  const linked = (title: string) =>
    repo.createTaskFromIssue({ projectId: project.id, title }, issue)
  return { repo, ws, project, linked }
}

describe('loadImportMatch: tasks sharing an issue', () => {
  it('matches the task of the same title among those holding the issue', async () => {
    const { repo, ws, project, linked } = await seed()
    await linked('Build UI')
    const second = await linked('Review UI')

    const match = await loadImportMatch(repo, ws.id)
    expect(match.task(project.id, 'Review UI', issue)?.id).toBe(second.id)
  })

  it('gives each planned task its own holder, then makes a new one', async () => {
    const { repo, ws, project, linked } = await seed()
    const first = await linked('Build UI')
    const second = await linked('Review UI')

    const match = await loadImportMatch(repo, ws.id)
    const got = [
      match.task(project.id, 'Other', issue)?.id,
      match.task(project.id, 'Other', issue)?.id,
      match.task(project.id, 'Other', issue)?.id,
    ]
    expect(got).toEqual([first.id, second.id, undefined])
  })
})
