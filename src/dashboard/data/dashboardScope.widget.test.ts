import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { ALL_SCOPE, type ReportScope } from '@/utils/reportScope'
import MetricWidget from '../widgets/MetricWidget.vue'
import type { MetricProps } from '../catalog/props'
import { provideDashboardScope } from './dashboardScope'

const CONFIG: MetricProps = {
  label: 'Entries today',
  measure: 'entries',
  source: { kind: 'report', range: 'today', groupBy: ['client'] },
}

/** One finished entry in each of two workspaces, both today. */
async function seed() {
  const repo = await getRepository()
  const add = async (workspace: string) => {
    const w = await repo.createWorkspace({ name: workspace, color: '#00ff00' })
    const p = await repo.createProject({
      workspaceId: w.id,
      name: `${workspace} project`,
      color: '#00ff00',
    })
    const t = await repo.createTask({ projectId: p.id, title: `${workspace} task` })
    const end = new Date()
    const start = new Date(end.getTime() - 60_000)
    await repo.createEntry({
      taskId: t.id,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
    })
    return { w, p }
  }
  return { home: await add('Home'), work: await add('Work') }
}

/** The metric under a dashboard page whose filter is `scope`. */
function mountUnder(scope: ReportScope | null) {
  const Host = defineComponent({
    setup() {
      if (scope) provideDashboardScope(ref(scope))
      return () => h(MetricWidget, { config: CONFIG })
    },
  })
  return mount(Host)
}

const value = (w: ReturnType<typeof mount>) => w.get('.metric-value').text()

describe('a widget on the filtered dashboard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('counts every workspace without a filter', async () => {
    await seed()
    const w = mountUnder(null)
    await flushPromises()
    expect(value(w)).toBe('2')
  })

  it('counts only the picked workspace or project', async () => {
    const { work } = await seed()
    const byWorkspace = mountUnder({ ...ALL_SCOPE, workspaceId: work.w.id })
    const byProject = mountUnder({ ...ALL_SCOPE, projectId: work.p.id })
    await flushPromises()
    expect(value(byWorkspace)).toBe('1')
    expect(value(byProject)).toBe('1')
  })
})
