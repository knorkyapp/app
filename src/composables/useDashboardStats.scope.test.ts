import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h, type PropType } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useDashboardStats } from './useDashboardStats'
import { useTimerStore } from '@/stores/timer'
import { localDateKey } from '@/utils/contributions'
import { ALL_SCOPE, type ReportScope } from '@/utils/reportScope'

const H = 3_600_000
const today = () => localDateKey(new Date())

// surfaces the scoped numbers the overview shows
const Harness = defineComponent({
  props: { scope: { type: Object as PropType<ReportScope>, required: true } },
  setup(props) {
    const stats = useDashboardStats(() => props.scope)
    return () =>
      h('div', [
        h('span', { class: 'wk' }, String(stats.weekMs.value)),
        h('span', { class: 'today' }, String(stats.daily.value.get(today()) ?? 0)),
        h('span', { class: 'events' }, String(stats.calendarEvents.value.length)),
        h(
          'span',
          { class: 'day-tasks' },
          stats
            .tasksForDay(today())
            .map((r) => r.title)
            .join(','),
        ),
      ])
  },
})

async function seed() {
  const repo = await getRepository()
  const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
  const pa = await repo.createProject({
    name: 'A',
    color: '#00ff00',
    clientId: c.id,
    workspaceId: 'w1',
  })
  const pb = await repo.createProject({
    name: 'B',
    color: '#0000ff',
    clientId: c.id,
    workspaceId: 'w1',
  })
  const pw = await repo.createProject({
    name: 'W2',
    color: '#ffff00',
    clientId: null,
    workspaceId: 'w2',
  })
  const ta = await repo.createTask({ projectId: pa.id, title: 'TaskA' })
  const tb = await repo.createTask({ projectId: pb.id, title: 'TaskB' })
  const tw = await repo.createTask({ projectId: pw.id, title: 'TaskW' })
  const now = new Date()
  const at = (hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour)
  for (const [task, hour] of [
    [ta, 6],
    [tb, 8],
    [tw, 10],
  ] as const) {
    await repo.createEntry({
      taskId: task.id,
      startTime: at(hour).toISOString(),
      endTime: new Date(at(hour).getTime() + H).toISOString(),
    })
  }
  return { c, pa, pb, pw, tb }
}

describe('useDashboardStats scope', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('counts only the chosen project, a running timer outside it included', async () => {
    const { pa, tb } = await seed()
    const timer = useTimerStore()
    await timer.start(tb.id, '') // running on project B

    const wrapper = mount(Harness, { props: { scope: { ...ALL_SCOPE, projectId: pa.id } } })
    await flushPromises()
    expect(Number(wrapper.find('.wk').text())).toBe(H)
    expect(Number(wrapper.find('.today').text())).toBe(H)
    expect(wrapper.find('.events').text()).toBe('1')
    expect(wrapper.find('.day-tasks').text()).toBe('TaskA')
    await timer.stopAll()
  })

  it('counts only the chosen workspace', async () => {
    await seed()
    const wrapper = mount(Harness, { props: { scope: { ...ALL_SCOPE, workspaceId: 'w2' } } })
    await flushPromises()
    expect(Number(wrapper.find('.wk').text())).toBe(H)
    expect(wrapper.find('.day-tasks').text()).toBe('TaskW')
  })

  it('counts everything under "All", a project without a client included', async () => {
    await seed()
    const wrapper = mount(Harness, { props: { scope: ALL_SCOPE } })
    await flushPromises()
    expect(Number(wrapper.find('.wk').text())).toBe(3 * H)
  })
})
