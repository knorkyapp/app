import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import type { SeedAgentWork } from '@/storage/Repository'
import type { TimeEntry } from '@/domain/types'
import { useSyncStore } from '@/stores/sync'
import TaskAgentWork from './TaskAgentWork.vue'

const M = 60_000

const work = (over: Partial<SeedAgentWork> & { id: string }): SeedAgentWork => ({
  agent: 'claude-code',
  sessionId: 's1',
  day: '2026-11-10',
  taskId: null,
  projectId: null,
  model: 'claude-opus-5-5', // $4 in, $20 out per million
  startedAt: '2026-11-10T08:00:00.000Z',
  lastAt: '2026-11-10T09:00:00.000Z',
  workMs: 0,
  turns: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...over,
})

const entry = (id: string, start: string, minutes: number): TimeEntry => ({
  id,
  taskId: 't',
  note: '',
  startTime: start,
  endTime: new Date(Date.parse(start) + minutes * M).toISOString(),
  durationMs: minutes * M,
  createdAt: start,
  updatedAt: start,
  deletedAt: null,
  ownerDeviceId: null,
  heartbeatAt: null,
})

let repo: MemoryRepository
let taskId: string

async function mountSection(entries: TimeEntry[] = [], timed = true) {
  const wrapper = mount(TaskAgentWork, { props: { taskId, entries, timed } })
  await flushPromises()
  return wrapper
}
const texts = (w: Awaited<ReturnType<typeof mountSection>>, sel: string) =>
  w.findAll(sel).map((e) => e.text())

describe('TaskAgentWork', () => {
  beforeEach(async () => {
    // a day in November 2026: "this month" is November
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T12:00:00'))
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
    const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#00ff00' })
    taskId = (await repo.createTask({ projectId: project.id, title: 'Build' })).id
  })
  afterEach(() => vi.useRealTimers())

  it('shows nothing when no agent worked on the task', async () => {
    await repo.seedAgentWork([work({ id: 'elsewhere', workMs: 60 * M })])
    const wrapper = await mountSection([entry('e1', '2026-11-10T09:00:00', 60)])
    expect(wrapper.find('[data-test="task-agent-work"]').exists()).toBe(false)
  })

  it('sets your time beside the agents, this month and in total, on one scale', async () => {
    await repo.seedAgentWork([
      work({ id: 'old', taskId, day: '2026-10-28', workMs: 650 * M }),
      work({ id: 'new', taskId, workMs: 100 * M }),
      work({ id: 'cx', taskId, agent: 'codex', model: 'gpt-x', workMs: 25 * M }),
    ])
    const wrapper = await mountSection([
      entry('e1', '2026-10-28T09:00:00', 60),
      entry('e2', '2026-11-10T09:00:00', 180),
    ])

    const month = wrapper.find('[data-test="agent-group-month"]')
    const total = wrapper.find('[data-test="agent-group-total"]')
    expect(month.find('[data-test="agent-you-time"]').text()).toBe('3:00')
    expect(month.find('[data-test="agent-agents-time"]').text()).toBe('2:05')
    expect(total.find('[data-test="agent-you-time"]').text()).toBe('4:00')
    expect(total.find('[data-test="agent-agents-time"]').text()).toBe('12:55')

    // the longest bar, the agents' total, is the whole width; the rest a share of it
    const widths = total
      .findAll('[data-test="agent-seg"]')
      .map((s) => (s.element as HTMLElement).style.width)
    expect(widths.map((w) => Math.round(parseFloat(w)))).toEqual([97, 3])
    const you = total.find('.ac-you').element as HTMLElement
    expect(Math.round(parseFloat(you.style.width))).toBe(31)

    // never one sum: the badge compares the totals
    expect(wrapper.find('[data-test="agent-ratio"]').text()).toBe('Total: agents 3.2× your time')
    expect(total.find('[role="img"]:last-of-type').attributes('aria-label')).toBe(
      'Agents 12:55: Claude Code 12:30, Codex 0:25',
    )
  })

  it('shows the total alone when everything happened this month', async () => {
    await repo.seedAgentWork([work({ id: 'a', taskId, workMs: 30 * M })])
    const wrapper = await mountSection([entry('e1', '2026-11-10T09:00:00', 60)])
    expect(wrapper.find('[data-test="agent-group-month"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="agent-group-total"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="agent-ratio"]').text()).toBe('Total: agents 50% of your time')
  })

  it('lists each agent with its tokens and price, partly priced marked', async () => {
    await repo.seedAgentWork([
      work({ id: 'priced', taskId, workMs: 60 * M, inputTokens: 1_000_000 }),
      work({ id: 'unpriced', taskId, sessionId: 's2', model: 'gpt-x', inputTokens: 1_100_000 }),
      work({ id: 'cx', taskId, agent: 'codex', model: 'gpt-x', workMs: 5 * M, inputTokens: 900 }),
    ])
    const wrapper = await mountSection()
    expect(texts(wrapper, '[data-test="agent-legend"]')).toEqual([
      'Claude Code · 2.1 M tokens · ≈ $4.00 (partly priced)',
      // a model without a price: its tokens, no price
      'Codex · 900 tokens',
    ])
  })

  it('shows the agents alone on a to-do, which holds no time of yours', async () => {
    await repo.seedAgentWork([work({ id: 'a', taskId, workMs: 30 * M })])
    const wrapper = await mountSection([], false)
    expect(wrapper.find('h3').text()).toBe('Coding agents')
    expect(wrapper.find('[data-test="agent-you-time"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="agent-ratio"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="agent-agents-time"]').text()).toBe('0:30')
  })

  it('reads again when sync brings new work', async () => {
    const wrapper = await mountSection()
    expect(wrapper.find('[data-test="task-agent-work"]').exists()).toBe(false)

    await repo.seedAgentWork([work({ id: 'a', taskId, workMs: 60 * M })])
    useSyncStore().revision++
    await flushPromises()
    expect(wrapper.find('[data-test="agent-agents-time"]').text()).toBe('1:00')
  })
})
