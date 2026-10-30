import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import type { SeedAgentWork } from '@/storage/Repository'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { ALL_SCOPE, clientScope, type ReportScope } from '@/utils/reportScope'
import { useAgentWork } from './useAgentWork'

const work = (over: Partial<SeedAgentWork> & { id: string }): SeedAgentWork => ({
  agent: 'claude-code',
  sessionId: over.id,
  day: '2026-10-29',
  taskId: null,
  projectId: null,
  model: 'claude-opus-5-5',
  startedAt: '2026-10-29T08:00:00.000Z',
  lastAt: '2026-10-29T09:00:00.000Z',
  workMs: 60_000,
  turns: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...over,
})

let repo: MemoryRepository

async function run(scope: ReportScope) {
  let result!: ReturnType<typeof useAgentWork>
  mount(
    defineComponent({
      setup() {
        result = useAgentWork(() => scope)
        return () => null
      },
    }),
  )
  await flushPromises()
  return result
}

describe('useAgentWork', () => {
  let acmeId: string

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 29, 12, 0, 0))
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
    const acme = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const other = await repo.createClient({ name: 'Other', color: '#0000ff', workspaceId: 'w1' })
    acmeId = acme.id
    const pa = await repo.createProject({
      name: 'A',
      color: '#00ff00',
      clientId: acme.id,
      workspaceId: 'w1',
    })
    const po = await repo.createProject({
      name: 'O',
      color: '#00ff00',
      clientId: other.id,
      workspaceId: 'w1',
    })
    const task = await repo.createTask({ projectId: pa.id, title: 'Build' })
    await repo.seedAgentWork([
      work({ id: 'by-task', taskId: task.id, inputTokens: 1 }),
      work({ id: 'by-project', projectId: pa.id, inputTokens: 10 }),
      work({ id: 'other-client', projectId: po.id, inputTokens: 100 }),
      work({ id: 'nowhere', inputTokens: 1000 }),
    ])
    await Promise.all([useProjectsStore().loadAll(), useTasksStore().loadAll()])
  })
  afterEach(() => vi.useRealTimers())

  it('counts everything with no scope chosen', async () => {
    const { month, hasAny } = await run(ALL_SCOPE)
    expect(month.value.tokens).toBe(1111)
    expect(hasAny.value).toBe(true)
  })

  it("counts a client's rows by their task or project, and no row without either", async () => {
    const { today, week, month, agents } = await run(clientScope(acmeId))
    expect(today.value.tokens).toBe(11)
    expect(week.value.tokens).toBe(11)
    expect(month.value.tokens).toBe(11)
    expect(agents.value.get('claude-code')?.tokens).toBe(11)
  })
})
