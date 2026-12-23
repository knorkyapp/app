// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import type { AgentAtWork } from '@/domain/types'
import { setClockOffset } from '@/utils/clock'
import { useAgentActivityStore } from './agentActivity'
import { reloadSynced } from './reloadSynced'

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 23, 10, minutes)).toISOString()

let answer: () => Promise<AgentAtWork[]>

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(at(0)) })
  setActivePinia(createPinia())
  __setRepository({ listAgentsAtWork: () => answer() } as never)
})
afterEach(() => {
  setClockOffset(0)
  __setRepository(null)
  vi.useRealTimers()
})

describe('agent activity', () => {
  it('names the agents at work on a task, after a sync brought their report', async () => {
    answer = async () => [
      { taskId: 't1', agent: 'claude-code', workingUntil: at(10) },
      { taskId: 't1', agent: 'codex', workingUntil: at(10) },
    ]
    await reloadSynced(new Set(['agent_work']))
    const store = useAgentActivityStore()
    expect(store.agentsOn('t1')).toBe('Claude Code, Codex')
    expect(store.agentsOn('t2')).toBe('')

    answer = async () => []
    await reloadSynced(new Set(['agent_work']))
    expect(store.agentsOn('t1')).toBe('')
  })

  it('drops an agent whose time ran out without another report, each at its own time', async () => {
    answer = async () => [
      { taskId: 't1', agent: 'claude-code', workingUntil: at(5) },
      { taskId: 't2', agent: 'claude-code', workingUntil: at(10) },
    ]
    const store = useAgentActivityStore()
    await store.load()

    vi.advanceTimersByTime(5 * 60_000 - 1)
    expect(store.agentsOn('t1')).toBe('Claude Code')
    vi.advanceTimersByTime(2)
    expect(store.agentsOn('t1')).toBe('')
    expect(store.agentsOn('t2')).toBe('Claude Code')
    vi.advanceTimersByTime(5 * 60_000)
    expect(store.agentsOn('t2')).toBe('')
  })

  it('ends on time after the clock is corrected', async () => {
    answer = async () => [{ taskId: 't1', agent: 'codex', workingUntil: at(10) }]
    const store = useAgentActivityStore()
    await store.load()

    setClockOffset(5 * 60_000) // this device was five minutes behind
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 10)
    expect(store.agentsOn('t1')).toBe('Codex')
    await vi.advanceTimersByTimeAsync(20)
    expect(store.agentsOn('t1')).toBe('')
  })

  it('keeps the newest answer when an older one comes late', async () => {
    let late!: (rows: AgentAtWork[]) => void
    answer = () => new Promise((resolve) => (late = resolve))
    const store = useAgentActivityStore()
    const first = store.load()
    await Promise.resolve()
    answer = async () => []
    await store.load()
    late([{ taskId: 't1', agent: 'codex', workingUntil: at(10) }])
    await first
    expect(store.agentsOn('t1')).toBe('')
  })
})
