// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { seedDemo } from './demoSeed'
import { DEMO, DEMO_NOTE_PASSWORD } from './demoData'
import { openNote, WrongNotePassword } from '@/notes/crypto/noteCipher'
import { priceOf } from '@/config/modelPrices'
import type { Repository } from '@/storage/Repository'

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

  it('gives My Day a pick, a leftover from yesterday, a star and a due date', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const tasks = await repo.listTasks({ includeDone: true })
    const by = (title: string) => tasks.find((t) => t.title === title)!
    expect(by('Büromaterial für das Frühjahr bestellen').myDay).toBe('2026-10-07')
    expect(by('Bilder komprimieren').myDay).toBe('2026-10-06')
    expect(by('Steuerunterlagen für den Steuerberater sortieren')).toMatchObject({
      starred: true,
      dueDate: '2026-10-07',
    })
    expect(tasks.filter((t) => t.starred)).toHaveLength(1)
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
  it("adds coding agents' work today, on demo tasks, one of it a model without a price", async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const work = await repo.listAgentWork('2026-10-07', '2026-10-07')
    const tasks = new Set((await repo.listTasks({ includeDone: true })).map((t) => t.id))
    expect(work.length).toBeGreaterThanOrEqual(2)
    expect(work.every((w) => w.taskId !== null && tasks.has(w.taskId))).toBe(true)
    expect(work.every((w) => w.workMs > 0 && w.lastAt <= NOW.toISOString())).toBe(true)
    expect(work.some((w) => priceOf(w.model) === null)).toBe(true)
    expect(work.some((w) => priceOf(w.model) !== null)).toBe(true)
    expect(new Set(work.map((w) => w.agent)).size).toBeGreaterThan(1)
    for (const w of work) {
      expect(w.id).toBe(`aw:${w.agent}:${w.day}:${w.taskId}:${w.sessionId}`)
    }
  })

  it('seeds a repository that cannot hold agent work without it', async () => {
    const memory = createMemoryAdapter()
    const { seedAgentWork, ...rest } = memory
    void seedAgentWork
    const repo: Repository = rest

    await seedDemo(repo, NOW)

    expect(await repo.listAllProjects()).toHaveLength(DEMO.projects.length)
    expect(await repo.listAgentWork('2026-01-01', '2026-12-31')).toEqual([])
  })

  it('has a to-do project, with to-do tasks one of which is done', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const project = (await repo.listAllProjects()).find((p) => p.defaultTaskType === 'todo')
    expect(project).toBeDefined()
    const tasks = (await repo.listTasks({ includeDone: true })).filter(
      (t) => t.projectId === project!.id,
    )
    expect(tasks).toHaveLength(3)
    expect(tasks.every((t) => t.taskType === 'todo')).toBe(true)
    expect(tasks.filter((t) => t.done)).toHaveLength(1)
    const entries = await Promise.all(tasks.map((t) => repo.listEntriesByTask(t.id)))
    expect(entries.flat()).toEqual([])
  })

  it('has a normal note with a list and an encrypted one that opens with its demo password', async () => {
    const repo = createMemoryAdapter()

    await seedDemo(repo, NOW)

    const notes = await repo.listNotes()
    expect(notes.map((n) => n.type).sort()).toEqual(['encrypted', 'normal'])
    const normal = notes.find((n) => n.type === 'normal')!
    expect(normal.body).toMatch(/^- /m)
    expect(normal.projectId).not.toBeNull()
    const sealed = notes.find((n) => n.type === 'encrypted')!
    expect(sealed.clientId).not.toBeNull()
    expect(sealed.body).not.toContain('stadtwerke-nord.example')
    const opened = await openNote(DEMO_NOTE_PASSWORD, sealed.body)
    expect(opened.text).toContain('stadtwerke-nord.example')
    await expect(openNote('not the password', sealed.body)).rejects.toBeInstanceOf(
      WrongNotePassword,
    )
  })
})
