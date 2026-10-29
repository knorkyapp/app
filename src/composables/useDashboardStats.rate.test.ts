import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useDashboardStats } from './useDashboardStats'
import { ALL_SCOPE } from '@/utils/reportScope'

const H = 3_600_000
const range = { fromMs: 0, toMs: 8_000_000_000_000 }

// the money the calendar's summary shows, as "CUR:cents" pairs
const Harness = defineComponent({
  setup() {
    const stats = useDashboardStats(() => ALL_SCOPE)
    return () =>
      h(
        'span',
        { class: 'earned' },
        stats
          .rangeSummary(range)
          .earned.map((e) => `${e.currency}:${e.cents}`)
          .join(','),
      )
  },
})

async function trackHour(taskId: string) {
  const repo = await getRepository()
  await repo.createEntry({
    taskId,
    startTime: '2026-10-01T08:00:00.000Z',
    endTime: '2026-10-01T09:00:00.000Z',
  })
}

async function earned(): Promise<string> {
  const wrapper = mount(Harness)
  await flushPromises()
  return wrapper.find('.earned').text()
}

describe('useDashboardStats prices time like the reports', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it("falls back to the workspace's rate when client and project have none", async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'W', color: '#123456', hourlyRateCents: 6000 })
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: ws.id })
    const p = await repo.createProject({
      name: 'Web',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: ws.id,
    })
    const t = await repo.createTask({ projectId: p.id, title: 'Build' })
    await trackHour(t.id)
    expect(await earned()).toBe(`${c.currency}:6000`)
  })

  it("prices a project without a client at its workspace's rate and currency", async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({
      name: 'W',
      color: '#123456',
      hourlyRateCents: 4000,
      currency: 'CHF',
    })
    const p = await repo.createProject({
      name: 'Own',
      color: '#00ff00',
      clientId: null,
      workspaceId: ws.id,
    })
    const t = await repo.createTask({ projectId: p.id, title: 'Write', hourlyRateCents: null })
    await trackHour(t.id)
    expect(await earned()).toBe('CHF:4000')
  })

  it('lets a task rate of 0 win over inherited rates', async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'W', color: '#123456', hourlyRateCents: 4000 })
    const p = await repo.createProject({
      name: 'Own',
      color: '#00ff00',
      clientId: null,
      workspaceId: ws.id,
      hourlyRateCents: 7000,
    })
    // a new task copies the project's rate; this one is set to free afterwards
    const created = await repo.createTask({ projectId: p.id, title: 'Free' })
    const t = await repo.updateTask({ ...created, hourlyRateCents: 0 }, created)
    await trackHour(t.id)
    expect(await earned()).toBe('')
  })
})
