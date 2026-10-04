import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { seedDemo, DEMO } from './demoSeed'

describe('seedDemo', () => {
  it('fills an empty database with the demo clients, projects and tasks', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo)

    const clients = await repo.listClients()
    expect(clients.map((c) => c.name).sort()).toEqual(DEMO.clients.map((c) => c.name).sort())
    const projects = await repo.listAllProjects()
    expect(projects).toHaveLength(DEMO.clients.flatMap((c) => c.projects).length)
    const tasks = await repo.listTasks()
    const titles = DEMO.clients.flatMap((c) =>
      c.projects.flatMap((p) => p.tasks.map((t) => t.title)),
    )
    expect(tasks.map((t) => t.title).sort()).toEqual([...titles].sort())
  })

  it('puts finished time on today, so the totals have something to show', async () => {
    const repo = createMemoryAdapter()
    const now = new Date(2026, 9, 5, 15, 0)

    await seedDemo(repo, now)

    const start = new Date(2026, 9, 5).toISOString()
    const end = new Date(2026, 9, 6).toISOString()
    const today = await repo.listEntries({ from: start, to: end })
    expect(today.length).toBeGreaterThan(0)
    expect(today.every((e) => e.endTime !== null)).toBe(true)
  })

  it('reuses the existing workspace rather than adding one', async () => {
    const repo = createMemoryAdapter()
    const ws = await repo.createWorkspace({ name: 'Mine', color: '#000000' })

    await seedDemo(repo)

    expect((await repo.listAllWorkspaces()).map((w) => w.id)).toEqual([ws.id])
    expect((await repo.listClients()).every((c) => c.workspaceId === ws.id)).toBe(true)
  })
})
