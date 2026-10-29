import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useDashboardStats } from './useDashboardStats'
import { clientScope } from '@/utils/reportScope'
import { useTimerStore } from '@/stores/timer'
import { localDateKey } from '@/utils/contributions'

const H = 3_600_000

// a harness that surfaces weekMs and today's daily total so we can assert on them
const Harness = defineComponent({
  props: { clientId: { type: String, default: null } },
  setup(props) {
    const stats = useDashboardStats(() => clientScope(props.clientId))
    return () =>
      h('div', [
        h('span', { class: 'wk' }, String(stats.weekMs.value)),
        h('span', { class: 'today' }, String(stats.daily.value.get(localDateKey(new Date())) ?? 0)),
      ])
  },
})

describe('useDashboardStats weekMs', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('sums this-week finished entries for the scoped client', async () => {
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Web',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    const t = await repo.createTask({ projectId: p.id, title: 'Build' })

    // a 2h finished entry earlier today (this week)
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 0, 0)
    const end = new Date(start.getTime() + 2 * H)
    await repo.createEntry({
      taskId: t.id,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
    })

    const wrapper = mount(Harness, { props: { clientId: c.id } })
    await flushPromises()
    expect(Number(wrapper.find('.wk').text())).toBe(2 * H)
  })

  it('excludes a running timer that belongs to a different client', async () => {
    const repo = await getRepository()
    const timer = useTimerStore()
    const a = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const b = await repo.createClient({ name: 'Beta', color: '#00ff00', workspaceId: 'w1' })
    const pb = await repo.createProject({
      name: 'BWeb',
      color: '#0000ff',
      clientId: b.id,
      workspaceId: 'w1',
    })
    const tb = await repo.createTask({ projectId: pb.id, title: 'BTask' })
    await timer.start(tb.id, '') // running on client B

    const wrapper = mount(Harness, { props: { clientId: a.id } })
    await flushPromises()
    expect(Number(wrapper.find('.wk').text())).toBe(0) // B's live time must not count for A
    expect(Number(wrapper.find('.today').text())).toBe(0)
    await timer.stopAll()
  })

  it("counts a running timer towards today's daily total, like it does for the week", async () => {
    const repo = await getRepository()
    const timer = useTimerStore()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Web',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    const t = await repo.createTask({ projectId: p.id, title: 'Build' })
    // a timer that has been running for an hour when the store picks it up
    const running = await repo.startTimer(t.id, '', 'test-device')
    await repo.setEntryDuration(running.id, 1 * H, 'test-device')
    await timer.init()

    const wrapper = mount(Harness, { props: { clientId: c.id } })
    await flushPromises()
    // the same live credit the week total already carries, on today's key
    const week = Number(wrapper.find('.wk').text())
    expect(week).toBeGreaterThanOrEqual(1 * H)
    expect(Number(wrapper.find('.today').text())).toBe(week)
    await timer.stopAll()
  })
})
