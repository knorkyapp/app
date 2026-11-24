import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { buildMetaIndex } from '@/utils/report/meta'
import ReportEntryTable from './ReportEntryTable.vue'
import type { Client, Project, Task, TimeEntry, Workspace } from '@/domain/types'

function workspace(): Workspace {
  return {
    id: 'w1',
    name: 'WS1',
    color: '#3257e8',
    icon: '',
    organizationId: null,
    hourlyRateCents: null,
    currency: 'EUR',
    sortOrder: 0,
    inDailyTotal: true,
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function client(): Client {
  return {
    id: 'c1',
    workspaceId: 'w1',
    name: 'Acme',
    color: '#3257e8',
    icon: '',
    hourlyRateCents: null,
    currency: 'EUR',
    lexwareContactId: null,
    sevdeskContactId: null,
    easybillCustomerId: null,
    taxType: 'net',
    taxRatePercentage: 19,
    goals: [],
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function project(): Project {
  return {
    id: 'p1',
    workspaceId: 'w1',
    clientId: 'c1',
    name: 'Website',
    color: '#1f9d57',
    hourlyRateCents: null,
    defaultTaskType: 'timed',
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function task(): Task {
  return {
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
    notes: '',
    tagIds: [] as string[],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}
function entry(id: string, startTime: string): TimeEntry {
  const start = Date.parse(startTime)
  return {
    id,
    taskId: 't1',
    note: 'wrote docs',
    startTime,
    endTime: new Date(start + 3_600_000).toISOString(),
    durationMs: 3_600_000,
    createdAt: startTime,
    updatedAt: startTime,
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
  }
}

function buildIndex() {
  return buildMetaIndex({
    workspaces: [workspace()],
    clients: [client()],
    projects: [project()],
    tasks: [task()],
    tags: [],
  })
}

function mountEntryTable(overrides: { entries?: TimeEntry[] } = {}) {
  const entries = overrides.entries ?? [
    entry('e1', '2026-08-01T09:00:00.000Z'),
    entry('e2', '2026-08-12T09:00:00.000Z'),
  ]
  return mount(ReportEntryTable, {
    props: { entries, index: buildIndex() },
    global: { plugins: [createPinia()] },
  })
}

describe('ReportEntryTable', () => {
  it('renders one row per entry with its resolved client, project and task', () => {
    const wrapper = mountEntryTable()
    const rows = wrapper.findAll('[data-test="entry-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Acme')
    expect(rows[0].text()).toContain('Build')
  })

  it('sorts entries newest first', () => {
    const wrapper = mountEntryTable()
    const rows = wrapper.findAll('[data-test="entry-row"]')
    expect(rows[0].text()).toContain('08/12/2026')
  })

  it('stacks client and project into one column', () => {
    const wrapper = mountEntryTable()
    const cells = wrapper.get('[data-test="entry-row"]').findAll('td')
    // date | client+project | task | note | hours — one column fewer than the CSV
    expect(cells).toHaveLength(5)
    const who = wrapper.get('[data-test="entry-client-project"]')
    expect(who.text()).toContain('Acme')
    expect(who.text()).toContain('Website')
  })

  it('shows the empty state when nothing matches', () => {
    const wrapper = mountEntryTable({ entries: [] })
    expect(wrapper.find('[data-test="entries-empty"]').exists()).toBe(true)
  })
})
