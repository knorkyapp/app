import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { seedDemo } from './demoSeed'
import { DEMO } from './demoData'

const NOW = new Date(2026, 9, 7, 15, 0) // a Wednesday afternoon
const allTasks = DEMO.projects.flatMap((p) => p.tasks)

describe('seedDemo', () => {
  it('fills an empty database with the demo clients, projects and tasks', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    expect((await repo.listClients()).map((c) => c.name).sort()).toEqual(
      DEMO.clients.map((c) => c.name).sort(),
    )
    expect(await repo.listAllProjects()).toHaveLength(DEMO.projects.length)
    const tasks = await repo.listTasks({ includeDone: true })
    expect(tasks.map((t) => t.title).sort()).toEqual(allTasks.map((t) => t.title).sort())
  })

  it('sets hourly rates, tax and goals, so reports have amounts', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const clients = await repo.listClients()
    expect(clients.every((c) => (c.hourlyRateCents ?? 0) > 0)).toBe(true)
    expect(new Set(clients.map((c) => c.taxType))).toContain('vatfree')
    expect(clients.some((c) => c.goals.length > 0)).toBe(true)
    const projects = await repo.listAllProjects()
    expect(projects.some((p) => p.hourlyRateCents !== null)).toBe(true)
    expect(projects.some((p) => p.clientId === null)).toBe(true) // a loose project
  })

  it('adds tags, estimates, done and non-billable tasks', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const tasks = await repo.listTasks({ includeDone: true })
    expect(tasks.some((t) => t.done)).toBe(true)
    expect(tasks.some((t) => !t.billable)).toBe(true)
    expect(tasks.some((t) => t.estimateMinutes !== null)).toBe(true)
    expect(tasks.some((t) => t.tagIds.length > 0)).toBe(true)
  })

  it('defines a task field of each type, with values on some tasks', async () => {
    const repo = createMemoryAdapter()
    await seedDemo(repo, NOW)
    const fields = await repo.listAllTaskFields()
    expect(fields.map((f) => f.type)).toEqual(['text', 'textarea', 'select'])
    const select = fields.find((f) => f.type === 'select')!
    expect(select.config.options.length).toBeGreaterThan(1)
    const tasks = await repo.listTasks({ includeDone: true })
    const values = (await Promise.all(tasks.map((t) => repo.listTaskFieldValues(t.id)))).flat()
    expect(new Set(values.map((v) => v.fieldId))).toEqual(new Set(fields.map((f) => f.id)))
    const options = new Set(select.config.options.map((o) => o.id))
    expect(values.filter((v) => v.fieldId === select.id).every((v) => options.has(v.value))).toBe(
      true,
    )
  })

  it('puts finished time on today and on earlier workdays of the last weeks', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const day = (d: number) => new Date(2026, 9, d).toISOString()
    const today = await repo.listEntries({ from: day(7), to: day(8) })
    expect(today.length).toBeGreaterThan(0)
    expect(today.every((e) => e.endTime !== null && e.endTime <= NOW.toISOString())).toBe(true)
    const earlier = await repo.listEntries({ from: day(7 - 21), to: day(7) })
    const days = new Set(earlier.map((e) => new Date(e.startTime).toDateString()))
    expect(days.size).toBeGreaterThanOrEqual(8)
    expect([...days].every((d) => ![0, 6].includes(new Date(d).getDay()))).toBe(true)
  })

  it('reuses the existing workspace rather than adding one', async () => {
    const repo = createMemoryAdapter()
    const ws = await repo.createWorkspace({ name: 'Mine', color: '#000000' })

    await seedDemo(repo, NOW)

    expect((await repo.listAllWorkspaces()).map((w) => w.id)).toEqual([ws.id])
    expect((await repo.listClients()).every((c) => c.workspaceId === ws.id)).toBe(true)
  })
})
