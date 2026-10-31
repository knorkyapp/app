import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import type { SeedAgentWork } from '@/storage/Repository'
import { i18n } from '@/i18n'
import { ALL_SCOPE } from '@/utils/reportScope'
import AgentWorkCard from './AgentWorkCard.vue'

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

async function mountCard() {
  const wrapper = mount(AgentWorkCard, { props: { scope: ALL_SCOPE } })
  await flushPromises()
  return wrapper
}

const column = (wrapper: Awaited<ReturnType<typeof mountCard>>, name: string) =>
  wrapper.find(`[data-test="agent-${name}"]`).text()

describe('AgentWorkCard', () => {
  beforeEach(() => {
    // Thursday 29 October 2026; the week starts on Monday the 26th
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 29, 12, 0, 0))
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
  })
  afterEach(() => {
    vi.useRealTimers()
    i18n.global.locale.value = 'en'
  })

  it('adds up today, this week and this month, prices marked as estimates', async () => {
    await repo.seedAgentWork([
      // today: 1:40, 1.1 M tokens, $4 + $2
      work({ id: 'today', workMs: 100 * 60_000, inputTokens: 1_000_000, outputTokens: 100_000 }),
      // Tuesday this week: 0:20, 0.5 M tokens, $2
      work({ id: 'tue', day: '2026-10-27', workMs: 20 * 60_000, inputTokens: 500_000 }),
      // earlier this month: 1:00, 1 M tokens, $4
      work({ id: 'oct5', day: '2026-10-05', workMs: 60 * 60_000, inputTokens: 1_000_000 }),
      // last month: counts nowhere
      work({ id: 'sep', day: '2026-09-30', workMs: 9 * 3_600_000, inputTokens: 9_000_000 }),
    ])
    const wrapper = await mountCard()

    expect(column(wrapper, 'today')).toContain('1:40')
    expect(column(wrapper, 'today')).toContain('1.1 M')
    expect(column(wrapper, 'today')).toContain('≈ $6.00')
    expect(column(wrapper, 'week')).toContain('2:00')
    expect(column(wrapper, 'week')).toContain('1.6 M')
    expect(column(wrapper, 'week')).toContain('≈ $8.00')
    expect(column(wrapper, 'month')).toContain('3:00')
    expect(column(wrapper, 'month')).toContain('2.6 M')
    expect(column(wrapper, 'month')).toContain('≈ $12.00')
    expect(wrapper.find('[data-test="agent-line"]').text()).toBe(
      'Claude Code: 3:00 · 2.6 M tokens · ≈ $12.00',
    )
    expect(wrapper.text()).toContain('Not your working time.')
  })

  it('wraps an agent line between its parts, so "≈" stays with its price', async () => {
    await repo.seedAgentWork([work({ id: 'today', workMs: 60_000, inputTokens: 1_000_000 })])
    const wrapper = await mountCard()

    const parts = wrapper.findAll('[data-test="agent-line-part"]')
    expect(parts.map((p) => p.text())).toEqual(['Claude Code: 0:01', '1 M tokens', '≈ $4.00'])
    expect(parts.every((p) => p.classes('agent-part'))).toBe(true)
  })

  it('shows the tokens of a model with no price, and no price', async () => {
    await repo.seedAgentWork([
      work({ id: 'x', model: 'some-other-model', workMs: 60_000, inputTokens: 2_100_000 }),
    ])
    const wrapper = await mountCard()

    expect(column(wrapper, 'today')).toContain('2.1 M')
    expect(wrapper.text()).not.toContain('$')
    expect(wrapper.text()).not.toContain('NaN')
  })

  it('is not there without agent work', async () => {
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="agent-work-card"]').exists()).toBe(false)
  })

  it('speaks German', async () => {
    i18n.global.locale.value = 'de'
    await repo.seedAgentWork([
      work({ id: 'today', workMs: 60_000, inputTokens: 2_100_000 }),
      work({ id: 'unpriced', sessionId: 's2', model: 'gpt-x', inputTokens: 1_000 }),
    ])
    const wrapper = await mountCard()

    expect(wrapper.find('h2').text()).toBe('Coding-Agenten')
    expect(wrapper.find('[data-test="agent-line"]').text()).toContain('(teilweise bepreist)')
    expect(column(wrapper, 'today')).toContain('Mio.')
    expect(wrapper.text()).toContain('Nicht deine Arbeitszeit.')
  })
})
