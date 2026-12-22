import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import type { DateRange } from '@/domain/types'
import { ALL_SCOPE } from '@/utils/reportScope'
import { ALL_TIME, currentRange, rangeOfMonth, useDashboardStats } from './useDashboardStats'

const H = 3_600_000

async function setup(range: () => DateRange) {
  const repo = createMemoryAdapter()
  __setRepository(repo)
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#00ff00' })
  const task = await repo.createTask({ projectId: project.id, title: 'T' })
  for (const month of [3, 5]) {
    await repo.createEntry({
      taskId: task.id,
      startTime: new Date(2026, month, 10, 9).toISOString(),
      endTime: new Date(2026, month, 10, 10).toISOString(),
    })
  }
  const read = vi.spyOn(repo, 'listEntries')
  let stats!: ReturnType<typeof useDashboardStats>
  const wrapper = mount(
    defineComponent({
      setup: () => void (stats = useDashboardStats(() => ALL_SCOPE, range)),
      template: '<div />',
    }),
  )
  await flushPromises()
  return { repo, read, stats, wrapper }
}

describe('useDashboardStats, limited to a range', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => __setRepository(null))

  it('reads and counts only the entries of the range', async () => {
    const { read, stats, wrapper } = await setup(() => rangeOfMonth('2026-06'))
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(rangeOfMonth('2026-06'))
    expect(stats.stats.value.totalMs).toBe(H)
    wrapper.unmount()
  })

  it('reads anew when the range changes, as when the goal card is expanded', async () => {
    const range = ref(rangeOfMonth('2026-06'))
    const { stats, wrapper } = await setup(() => range.value)
    range.value = ALL_TIME
    expect(stats.stats.value.totalMs).toBe(H) // the figures stay meanwhile
    await flushPromises()
    expect(stats.stats.value.totalMs).toBe(2 * H)
    wrapper.unmount()
  })

  it('keeps the read started last when an earlier one ends after it', async () => {
    const range = ref(ALL_TIME)
    const { repo, read, stats, wrapper } = await setup(() => range.value)
    const all = await repo.listEntries(ALL_TIME)
    let endSlow!: () => void
    read.mockImplementationOnce(() => new Promise((r) => (endSlow = () => r(all))))
    const slow = stats.reload()
    await flushPromises()
    range.value = rangeOfMonth('2026-06')
    await flushPromises()
    endSlow()
    await slow
    expect(stats.stats.value.totalMs).toBe(H)
    wrapper.unmount()
  })
})

describe('the ranges', () => {
  it('takes in the week that began in the month before', () => {
    // Wednesday 1 July 2026; its week began on Monday 29 June
    const { from, to } = currentRange(new Date(2026, 6, 1, 12), 'monday')
    expect(from).toBe(new Date(2026, 5, 29).toISOString())
    expect(to).toBe(ALL_TIME.to)
  })

  it('begins with the month when the week is younger', () => {
    const { from } = currentRange(new Date(2026, 6, 15), 'monday')
    expect(from).toBe(new Date(2026, 6, 1).toISOString())
  })

  it('spans a local month, over the turn of the year too', () => {
    expect(rangeOfMonth('2026-12')).toEqual({
      from: new Date(2026, 11, 1).toISOString(),
      to: new Date(2027, 0, 1).toISOString(),
    })
  })

  it('leaves nothing out for an address that names no month', () => {
    expect(rangeOfMonth('2026-13')).toEqual(ALL_TIME)
    expect(rangeOfMonth('nonsense')).toEqual(ALL_TIME)
  })
})
