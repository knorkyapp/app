import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { useAgentActivityStore } from '@/stores/agentActivity'
import type { Task } from '@/domain/types'
import TaskCard from './TaskCard.vue'

// The pulsing mark of a coding agent at work, on the task card.

const task = (over: Partial<Task>): Task => ({
  id: 't1',
  projectId: 'p1',
  parentId: null,
  title: 'Build',
  estimateMinutes: null,
  billable: true,
  done: false,
  taskType: 'timed',
  dueDate: null,
  starred: false,
  myDay: null,
  tagIds: [],
  sortOrder: 0,
  hourlyRateCents: null,
  createdAt: '2026-06-09T10:00:00.000Z',
  updatedAt: '2026-06-09T10:00:00.000Z',
  deletedAt: null,
  ...over,
})
const card = (over: Partial<Task> = {}, running = false) =>
  mount(TaskCard, {
    props: { task: task(over), color: '#3257e8', running, anyRunning: running, totalMs: 0 },
  })
const DOT = '[data-test="agent-working"]'

let atWork: string[]
beforeEach(() => {
  setActivePinia(createPinia())
  atWork = ['t1']
  const workingUntil = new Date(Date.now() + 600_000).toISOString()
  __setRepository({
    listAgentsAtWork: async () =>
      atWork.map((taskId) => ({ taskId, agent: 'claude-code', workingUntil })),
  } as never)
})
afterEach(() => __setRepository(null))

describe('TaskCard while an agent works', () => {
  it('shows the dot, says who works, and drops it when the agent is done', async () => {
    const w = card()
    expect(w.find(DOT).exists()).toBe(false)

    await useAgentActivityStore().load()
    await flushPromises()
    expect(w.find(DOT).attributes('aria-label')).toBe('Working on this task now: Claude Code')
    // the person's own timer does not run, and does not look as if it did
    expect(w.find('.live-dot').classes()).toContain('is-hidden')

    atWork = []
    await useAgentActivityStore().load()
    await flushPromises()
    expect(w.find(DOT).exists()).toBe(false)
  })

  it('shows it on a to-do, beside a running timer, and on no other task', async () => {
    await useAgentActivityStore().load()
    expect(card({ taskType: 'todo' }).find(DOT).exists()).toBe(true)
    const running = card({}, true)
    expect(running.find(DOT).exists()).toBe(true)
    expect(running.find('.live-dot').classes()).not.toContain('is-hidden')
    expect(card({ id: 't2' }).find(DOT).exists()).toBe(false)
  })
})
