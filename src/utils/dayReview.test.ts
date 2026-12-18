// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { AgentWork, TimeEntry } from '@/domain/types'
import {
  TASK_COLORS,
  dayRange,
  dayTotalMs,
  groupAgentWorkByTask,
  reviewDay,
  shiftDay,
  summarizeDay,
  taskColor,
} from './dayReview'

function entry(over: Partial<TimeEntry> & Pick<TimeEntry, 'id' | 'taskId'>): TimeEntry {
  return {
    startTime: '2026-12-02T09:00:00.000Z',
    endTime: '2026-12-02T10:00:00.000Z',
    durationMs: 3_600_000,
    note: '',
    createdAt: '2026-12-02T09:00:00.000Z',
    updatedAt: '2026-12-02T09:00:00.000Z',
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
    ...over,
  }
}

describe('shiftDay', () => {
  it('moves back and forward across months and years', () => {
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30')
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('dayRange', () => {
  it('runs from local midnight to the next local midnight', () => {
    const { from, to } = dayRange('2026-12-02')
    expect(new Date(from)).toEqual(new Date(2026, 11, 2))
    expect(new Date(to)).toEqual(new Date(2026, 11, 3))
  })
})

describe('reviewDay', () => {
  it('defaults to yesterday', () => {
    expect(reviewDay(undefined, '2026-12-04')).toBe('2026-12-03')
  })
  it('keeps a valid day up to today', () => {
    expect(reviewDay('2026-12-04', '2026-12-04')).toBe('2026-12-04')
    expect(reviewDay('2026-11-20', '2026-12-04')).toBe('2026-11-20')
  })
  it('refuses a future day and a value that is no day', () => {
    expect(reviewDay('2026-12-05', '2026-12-04')).toBe('2026-12-03')
    expect(reviewDay('2026-02-30', '2026-12-04')).toBe('2026-12-03')
    expect(reviewDay(['2026-12-01'], '2026-12-04')).toBe('2026-12-03')
  })
})

describe('summarizeDay', () => {
  const credited = (e: TimeEntry) => e.durationMs

  it('sums each task, most time first, entries newest first', () => {
    const rows = summarizeDay(
      [
        entry({ id: 'a1', taskId: 'a', durationMs: 600_000 }),
        entry({ id: 'b1', taskId: 'b', durationMs: 3_600_000 }),
        entry({ id: 'a2', taskId: 'a', durationMs: 300_000, startTime: '2026-12-02T15:00:00Z' }),
      ],
      credited,
    )
    expect(rows.map((r) => [r.taskId, r.totalMs])).toEqual([
      ['b', 3_600_000],
      ['a', 900_000],
    ])
    expect(rows[1].entries.map((e) => e.id)).toEqual(['a2', 'a1'])
    expect(dayTotalMs(rows)).toBe(4_500_000)
  })

  it('marks a task with a running entry and counts its live share', () => {
    const rows = summarizeDay(
      [entry({ id: 'r', taskId: 'a', endTime: null, durationMs: 0 })],
      (e) => (e.endTime === null ? 120_000 : e.durationMs),
    )
    expect(rows[0]).toMatchObject({ running: true, totalMs: 120_000 })
  })

  it('gives no rows for a day without entries', () => {
    expect(summarizeDay([], credited)).toEqual([])
  })
})

describe('taskColor', () => {
  it('gives the tasks different colours, starting over past the last', () => {
    const first = TASK_COLORS.map((_, i) => taskColor(i))
    expect(new Set(first).size).toBe(TASK_COLORS.length)
    expect(taskColor(TASK_COLORS.length)).toBe(taskColor(0))
  })
})

function work(over: Partial<AgentWork> & Pick<AgentWork, 'id'>): AgentWork {
  return {
    agent: 'claude-code',
    sessionId: 's1',
    day: '2026-12-03',
    taskId: 't1',
    projectId: null,
    model: 'unknown-model',
    startedAt: '2026-12-03T09:00:00.000Z',
    lastAt: '2026-12-03T10:00:00.000Z',
    workMs: 60_000,
    turns: 1,
    inputTokens: 10,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...over,
  }
}

describe('groupAgentWorkByTask', () => {
  it('sums each task’s agents, the most agent time first, work without a task last', () => {
    const groups = groupAgentWorkByTask([
      work({ id: 'a', taskId: 't1', workMs: 60_000 }),
      work({ id: 'b', taskId: 't2', workMs: 120_000, agent: 'codex' }),
      work({ id: 'c', taskId: 't1', workMs: 30_000, agent: 'codex' }),
      work({ id: 'd', taskId: null, workMs: 600_000 }),
      work({ id: 'e', taskId: 't1', workMs: 60_000 }),
    ])
    expect(groups.map((g) => [g.taskId, g.totals.workMs])).toEqual([
      ['t1', 150_000],
      ['t2', 120_000],
      [null, 600_000],
    ])
    expect(groups[0].agents.map((a) => [a.agent, a.totals.workMs])).toEqual([
      ['claude-code', 120_000],
      ['codex', 30_000],
    ])
    expect(groups[0].totals.tokens).toBe(30)
  })
})
