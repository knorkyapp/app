import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import type { SeedAgentWork } from '@/storage/Repository'
import { useSyncStore } from '@/stores/sync'
import TaskAgentWork from './TaskAgentWork.vue'

const work = (over: Partial<SeedAgentWork> & { id: string }): SeedAgentWork => ({
  agent: 'claude-code',
  sessionId: 's1',
  day: '2026-10-29',
  taskId: null,
  projectId: null,
  model: 'claude-opus-5-5', // $4 in, $20 out per million
  startedAt: '2026-10-29T08:00:00.000Z',
  lastAt: '2026-10-29T09:00:00.000Z',
  workMs: 0,
  turns: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...over,
})

let repo: MemoryRepository
let taskId: string

async function mountLine() {
  // inside a <dl>, as the task details show it
  const wrapper = mount(
    {
      components: { TaskAgentWork },
      props: ['id'],
      template: '<dl><TaskAgentWork :task-id="id" /></dl>',
    },
    { props: { id: taskId } },
  )
  await flushPromises()
  return wrapper
}

describe('TaskAgentWork', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
    const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#00ff00' })
    taskId = (await repo.createTask({ projectId: project.id, title: 'Build' })).id
  })

  it('shows nothing when no agent worked on the task', async () => {
    await repo.seedAgentWork([work({ id: 'elsewhere', workMs: 60_000 })])
    const wrapper = await mountLine()
    expect(wrapper.find('dt').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-agent-line"]').exists()).toBe(false)
  })

  it('shows one line per agent, every day of the task added up', async () => {
    await repo.seedAgentWork([
      work({ id: 'a', taskId, workMs: 60 * 60_000, inputTokens: 1_000_000 }),
      work({ id: 'b', taskId, day: '2026-10-30', workMs: 40 * 60_000, outputTokens: 55_000 }),
      work({
        id: 'c',
        taskId,
        agent: 'codex',
        model: 'gpt-x',
        workMs: 5 * 60_000,
        inputTokens: 900,
      }),
    ])
    const wrapper = await mountLine()
    const lines = wrapper.findAll('[data-test="task-agent-line"]').map((l) => l.text())
    expect(lines).toEqual([
      'Claude Code: 1:40 · 1.1 M tokens · ≈ $5.10',
      // a model without a price: its tokens, no price
      'Codex: 0:05 · 900 tokens',
    ])
  })

  it('marks a price that leaves part of the tokens unpriced', async () => {
    await repo.seedAgentWork([
      work({ id: 'priced', taskId, workMs: 60 * 60_000, inputTokens: 1_000_000 }),
      work({ id: 'unpriced', taskId, sessionId: 's2', model: 'gpt-x', inputTokens: 1_100_000 }),
    ])
    const wrapper = await mountLine()
    expect(wrapper.find('[data-test="task-agent-line"]').text()).toBe(
      'Claude Code: 1:00 · 2.1 M tokens · ≈ $4.00 (partly priced)',
    )
  })

  it('wraps the line between its parts, so "≈" stays with its price', async () => {
    await repo.seedAgentWork([work({ id: 'a', taskId, workMs: 60_000, inputTokens: 1_000_000 })])
    const wrapper = await mountLine()
    const parts = wrapper.findAll('[data-test="task-agent-part"]')
    expect(parts.map((p) => p.text())).toEqual(['Claude Code: 0:01', '1 M tokens', '≈ $4.00'])
    expect(parts.every((p) => p.classes('agent-part'))).toBe(true)
  })

  it('reads again when sync brings new work', async () => {
    const wrapper = await mountLine()
    expect(wrapper.find('[data-test="task-agent-line"]').exists()).toBe(false)

    await repo.seedAgentWork([work({ id: 'a', taskId, workMs: 60_000, inputTokens: 1_000 })])
    useSyncStore().revision++
    await flushPromises()
    expect(wrapper.find('[data-test="task-agent-line"]').text()).toContain('Claude Code: 0:01')
  })
})
