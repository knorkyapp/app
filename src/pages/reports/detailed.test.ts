import { describe, it, expect, vi, type Mock, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import { useTasksStore } from '@/stores/tasks'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { localDateKey } from '@/utils/contributions'
import Report from './detailed.vue'
import { APP_SLUG } from '@/config/app'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/reports/detailed', component: Report },
    { path: '/', component: { template: '<div />' } },
  ],
})

// `saveTextFile` owns the native dialog / browser download, which is outside
// what this page test should exercise. It's mocked at the module boundary so
// export tests only assert on the CSV text and filename the page builds.
const saveTextFileMock = vi.fn()
vi.mock('@/utils/saveTextFile', () => ({
  saveTextFile: (...args: unknown[]) => saveTextFileMock(...args),
}))

// A plain-string spy on top of the real toasts store: `show()` takes a
// `{ message }` object, but what these tests actually care about is the
// message text, so the wrapper here unpacks it.
let toastSpy: Mock<(message: string) => void>

beforeEach(() => {
  saveTextFileMock.mockReset()
  saveTextFileMock.mockResolvedValue(true)
})

// Reassigned by seedWorkspace() for each fresh memory adapter: buildMetaIndex
// only resolves a task whose workspace is actually among the loaded
// workspaces (a missing one reads as deleted, see meta.ts), so every seed
// helper below needs a real, created workspace rather than a bare literal.
let workspaceId = 'w1'

async function seedWorkspace() {
  const repo = await getRepository()
  const workspace = await repo.createWorkspace({ name: 'Workspace', color: '#333333' })
  workspaceId = workspace.id
}

// Fixed baseline for the explicit-range tests: two clients, dated inside
// August 2026 so the 2026-08-01..2026-09-01 window matches them and the
// 2020-01-01..2020-02-01 window does not.
//
// Acme's task deliberately carries two tags and is inside this range, so when
// the group:'client' test sees no tag-fan-out notice, that proves the
// dimension guard hid it rather than the range simply lacking a multi-tagged
// task.
async function seedAugustBaseline() {
  const repo = await getRepository()
  const acme = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId })
  const acmeProject = await repo.createProject({
    name: 'Site',
    color: '#00aa00',
    clientId: acme.id,
    workspaceId,
  })
  const urgent = await repo.createTag({ workspaceId, name: 'urgent', color: '#ff0000' })
  const later = await repo.createTag({ workspaceId, name: 'later', color: '#0000ff' })
  const acmeTask = await repo.createTask({
    projectId: acmeProject.id,
    title: 'Build',
    tagIds: [urgent.id, later.id],
  })
  await repo.createEntry({
    taskId: acmeTask.id,
    startTime: '2026-08-15T09:00:00.000Z',
    endTime: '2026-08-15T11:00:00.000Z', // 2h
    note: '',
  })

  const globex = await repo.createClient({ name: 'Globex', color: '#0000ff', workspaceId })
  const globexProject = await repo.createProject({
    name: 'API',
    color: '#ffff00',
    clientId: globex.id,
    workspaceId,
  })
  const globexTask = await repo.createTask({ projectId: globexProject.id, title: 'Deploy' })
  await repo.createEntry({
    taskId: globexTask.id,
    startTime: '2026-08-16T09:00:00.000Z',
    endTime: '2026-08-16T10:00:00.000Z', // 1h
    note: '',
  })
}

// Dated "this month" (real clock) so it is picked up by the default range the
// page falls back to when the route carries no from/to — used by the tests
// that rely on that default instead of an explicit range.
function thisMonthDay(day: number, hour: number): string {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), day, hour, 0, 0).toISOString()
}

async function seedMultiTaggedTask() {
  const repo = await getRepository()
  const client = await repo.createClient({ name: 'TodayCo', color: '#aa00aa', workspaceId })
  const project = await repo.createProject({
    name: 'Ongoing',
    color: '#00aaaa',
    clientId: client.id,
    workspaceId,
  })
  const urgent = await repo.createTag({ workspaceId, name: 'urgent', color: '#ff0000' })
  const later = await repo.createTag({ workspaceId, name: 'later', color: '#0000ff' })
  const task = await repo.createTask({
    projectId: project.id,
    title: 'Multi-tag work',
    tagIds: [urgent.id, later.id],
  })
  await repo.createEntry({
    taskId: task.id,
    startTime: thisMonthDay(15, 9),
    endTime: thisMonthDay(15, 10),
    note: '',
  })
}

/**
 * An entry whose task cannot be resolved: the client is deleted (which
 * cascades a soft-delete onto its project and task), and only THEN is an
 * entry created against that task. The memory adapter's create-entry guard
 * only checks that the task id was ever known (`Map.has`), not that it is
 * still live, so the entry is created successfully — but `listTasks` (and so
 * the report's meta index) excludes soft-deleted tasks, leaving the entry
 * unresolved exactly like a real data race would.
 */
async function seedOrphanEntry() {
  const repo = await getRepository()
  const ghostClient = await repo.createClient({
    name: 'GhostCo',
    color: '#999999',
    workspaceId,
  })
  const ghostProject = await repo.createProject({
    name: 'Gone',
    color: '#999999',
    clientId: ghostClient.id,
    workspaceId,
  })
  const ghostTask = await repo.createTask({ projectId: ghostProject.id, title: 'Ghost task' })
  await repo.deleteClient(ghostClient.id)
  await repo.createEntry({
    taskId: ghostTask.id,
    startTime: thisMonthDay(20, 9),
    endTime: thisMonthDay(20, 10),
    note: '',
  })
}

/**
 * One task worked on two different days inside the August baseline range.
 * Money is billed per (currency, rate, task) and rounded once per group and
 * once again for the totals row (see totals.ts) — grouping this by 'date'
 * splits the task's time across two rows, which is the other source of
 * non-additive rows besides tag fan-out.
 */
async function seedTaskSpanningDays() {
  const repo = await getRepository()
  const client = await repo.createClient({ name: 'SpanCo', color: '#123456', workspaceId })
  const project = await repo.createProject({
    name: 'Spanning',
    color: '#654321',
    clientId: client.id,
    workspaceId,
  })
  const task = await repo.createTask({ projectId: project.id, title: 'Long haul' })
  await repo.createEntry({
    taskId: task.id,
    startTime: '2026-08-10T09:00:00.000Z',
    endTime: '2026-08-10T09:18:20.000Z',
    note: '',
  })
  await repo.createEntry({
    taskId: task.id,
    startTime: '2026-08-11T09:00:00.000Z',
    endTime: '2026-08-11T09:18:20.000Z',
    note: '',
  })
}

/**
 * A task linked to an external issue, worked on inside the August baseline
 * range. The Detailed CSV must carry the linked issue's identifier
 * (the invoice item number).
 */
async function seedLinkedTask() {
  const repo = await getRepository()
  const client = await repo.createClient({ name: 'LinkCo', color: '#abcdef', workspaceId })
  const project = await repo.createProject({
    name: 'Tracked issues',
    color: '#fedcba',
    clientId: client.id,
    workspaceId,
  })
  const task = await repo.createTask({ projectId: project.id, title: 'Fix the bug' })
  await repo.linkTask(task.id, {
    source: 'linear',
    externalId: 'ext-1',
    identifier: 'ENG-42',
    url: 'https://linear.app/issue/ENG-42',
  })
  await repo.createEntry({
    taskId: task.id,
    startTime: '2026-08-17T09:00:00.000Z',
    endTime: '2026-08-17T10:00:00.000Z',
    note: '',
  })
}

async function seedSavedView() {
  const repo = await getRepository()
  await repo.createSavedView({
    workspaceId,
    name: 'Old, filtered view',
    query: {
      from: '2020-01-01T00:00:00.000Z',
      to: '2020-02-01T00:00:00.000Z',
      clientIds: ['some-client-id'],
    },
    groupBy: ['project'],
    mode: 'detailed',
  })
}

async function mountReport(
  opts: {
    route?: Record<string, string>
    withOrphanEntry?: boolean
    withSavedView?: boolean
    withSpanningTask?: boolean
    withLinkedTask?: boolean
    withBreak?: boolean
  } = {},
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  __setRepository(createMemoryAdapter())
  await seedWorkspace()

  toastSpy = vi.fn()
  vi.spyOn(useToastsStore(), 'show').mockImplementation((toast) => {
    toastSpy(toast.message)
    return 0
  })

  await seedAugustBaseline()
  await seedMultiTaggedTask()
  if (opts.withOrphanEntry) await seedOrphanEntry()
  if (opts.withSavedView) await seedSavedView()
  if (opts.withSpanningTask) await seedTaskSpanningDays()
  if (opts.withLinkedTask) await seedLinkedTask()
  if (opts.withBreak) {
    const repo = await getRepository()
    await repo.addBreak('d', '2026-08-15T12:00:00.000Z', '2026-08-15T12:45:00.000Z', '')
  }

  await router.push({ path: '/reports/detailed', query: opts.route ?? {} })
  await router.isReady()
  const wrapper = mount(Report, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Report overview page', () => {
  it('renders one row per group with its total, sorted by time', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
    })
    const rows = wrapper.findAll('[data-test="group-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Acme')
    // Acme's task carries two tags and is in range, but the dimension is
    // 'client': the fan-out notice must stay hidden here, and nothing is
    // unresolved, so neither notice should render.
    expect(wrapper.find('[data-test="tag-fan-out"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="report-unresolved"]').exists()).toBe(false)
  })

  it('shows the empty state rather than a blank table when nothing matches', async () => {
    const wrapper = await mountReport({
      route: { from: '2020-01-01T00:00:00.000Z', to: '2020-02-01T00:00:00.000Z', group: 'client' },
    })
    expect(wrapper.find('[data-test="report-empty"]').exists()).toBe(true)
  })

  it('warns that tag rows do not add up when grouping by tag', async () => {
    const wrapper = await mountReport({ route: { group: 'tag' } })
    expect(wrapper.find('[data-test="tag-fan-out"]').exists()).toBe(true)
  })

  // Rows can also fail to add up to the total when a single task's
  // time is split across more than one group by a temporal dimension
  // (date/week/month) — a second, independent cause from tag fan-out, and
  // the note must cover it too.
  it('warns that rows do not add up when a single task spans several date groups', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'date' },
      withSpanningTask: true,
    })
    expect(wrapper.find('[data-test="task-span-note"]').exists()).toBe(true)
  })

  it('does not warn about spanning groups when no task is actually split across any', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
      withSpanningTask: true,
    })
    expect(wrapper.find('[data-test="task-span-note"]').exists()).toBe(false)
  })

  it('surfaces unresolved entries instead of dropping them silently', async () => {
    const wrapper = await mountReport({ withOrphanEntry: true })
    expect(wrapper.find('[data-test="report-unresolved"]').text()).toContain('1')
  })

  // The unresolved-entries notice is derived from the meta index,
  // which is built from five stores loaded independently in onMounted. If
  // the entry fetch resolves before those store loads do, every entry looks
  // unresolvable and the page would flash a spurious data-integrity warning
  // caused by nothing. `loading` must gate on the store loads too.
  it('does not show a spurious unresolved-entries notice while the lookups are still loading', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    await seedWorkspace()
    await seedAugustBaseline()
    await seedMultiTaggedTask()

    // Delay just the tasks store's loadAll so it resolves after the entry
    // fetch would — simulating the store-load-loses-the-race scenario.
    const tasksStore = useTasksStore()
    const originalLoadAll = tasksStore.loadAll.bind(tasksStore)
    let releaseTasksLoad: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      releaseTasksLoad = resolve
    })
    vi.spyOn(tasksStore, 'loadAll').mockImplementation(async () => {
      await gate
      await originalLoadAll()
    })

    await router.push({
      path: '/reports/detailed',
      query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
    })
    await router.isReady()
    const wrapper = mount(Report, { global: { plugins: [pinia, router] } })
    await flushPromises()

    // the tasks store hasn't resolved yet: still loading, and no premature
    // "everything is unresolved" notice
    expect(wrapper.find('[data-test="report-loading"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="report-unresolved"]').exists()).toBe(false)

    releaseTasksLoad()
    await flushPromises()

    expect(wrapper.find('[data-test="report-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="report-unresolved"]').exists()).toBe(false)
  })
})

describe('Report break time', () => {
  const AUGUST = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }

  it('shows the break time in the range beside the work totals', async () => {
    const wrapper = await mountReport({ route: AUGUST, withBreak: true })
    const stat = wrapper.find('[data-test="report-breaks"]')
    expect(stat.text()).toContain('45m')
    expect(stat.text()).toContain('Breaks')
  })

  it('shows no break line when the range holds no break', async () => {
    const wrapper = await mountReport({ route: AUGUST })
    expect(wrapper.find('[data-test="report-breaks"]').exists()).toBe(false)
  })
})

describe('Report detailed mode', () => {
  it('renders the filtered entries as a flat, read-only list', async () => {
    // default "this month" range: only seedMultiTaggedTask's entry is in it
    const wrapper = await mountReport({ route: { mode: 'detailed' } })
    const rows = wrapper.findAll('[data-test="entry-row"]')
    expect(rows).toHaveLength(1)

    // no per-entry editor is wired up: clicking a row must not open one
    await rows[0].trigger('click')
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(false)
  })

  // Detailed mode must not drop unresolvable entries silently either:
  // ReportTotals, which carries the notice, renders in both modes.
  it('surfaces unresolved entries in Detailed mode too, not just Overview', async () => {
    const wrapper = await mountReport({ withOrphanEntry: true, route: { mode: 'detailed' } })
    expect(wrapper.find('[data-test="report-unresolved"]').text()).toContain('1')
  })
})

// Only the date range needs a repository round trip (the push-down
// contract narrows adapters by from/to only) — grouping, mode and every
// filter are pure client-side operations over the already-loaded entries.
describe('Report entry fetching', () => {
  it('does not re-fetch entries when only grouping or mode changes', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
    })
    const repo = await getRepository()
    const spy = vi.spyOn(repo, 'listEntries')

    await router.push({
      path: '/reports/detailed',
      query: { ...router.currentRoute.value.query, group: 'task' },
    })
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()

    await router.push({
      path: '/reports/detailed',
      query: { ...router.currentRoute.value.query, mode: 'detailed' },
    })
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()

    void wrapper // keep the mounted instance alive for the router-driven updates above
  })

  it('re-fetches once the date range actually changes', async () => {
    await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
    })
    const repo = await getRepository()
    const spy = vi.spyOn(repo, 'listEntries')

    await router.push({
      path: '/reports/detailed',
      query: {
        ...router.currentRoute.value.query,
        from: '2020-01-01T00:00:00.000Z',
        to: '2020-02-01T00:00:00.000Z',
      },
    })
    await flushPromises()
    // Report instances from earlier tests stay mounted on the shared router
    // and repository (nothing here unmounts them), so they reload too and an
    // exact call count would include theirs. "At least one call" is the
    // assertion that holds regardless. The sibling test above is unaffected:
    // a non-range change fires no call from any instance.
    expect(spy).toHaveBeenCalled()
  })
})

/** Opens the views menu and applies its first view. The menu is a popup at
 *  the end of the page, not inside the report's own element. */
async function pickSavedView(wrapper: Awaited<ReturnType<typeof mountReport>>) {
  await wrapper.find('[data-test="views-toggle"]').trigger('click')
  await flushPromises()
  const views = document.querySelectorAll<HTMLElement>('[data-test="saved-view"]')
  views[views.length - 1]?.click()
}

describe('Saved views on the report page', () => {
  it('applies a saved view by writing it into the URL rather than local state', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
      withSavedView: true,
    })
    await pickSavedView(wrapper)
    await flushPromises()

    expect(router.currentRoute.value.query.from).toBe('2020-01-01T00:00:00.000Z')
    expect(router.currentRoute.value.query.to).toBe('2020-02-01T00:00:00.000Z')
    expect(router.currentRoute.value.query.clients).toBe('some-client-id')
    expect(router.currentRoute.value.query.group).toBe('project')
    // the view's own mode, not the overview mode the page was showing
    expect(router.currentRoute.value.query.mode).toBe('detailed')
  })

  // Being "inside" a view has to be visible outside the switcher too, or the
  // only way to tell which report you are reading is to open a dropdown.
  it('names the applied view as the last breadcrumb', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', group: 'client' },
      withSavedView: true,
    })
    const crumbs = useBreadcrumbsStore()
    expect(crumbs.items.map((c) => c.label)).toEqual(['Reports', 'Detailed report'])
    expect(crumbs.items[0].to).toBe('/reports')

    await pickSavedView(wrapper)
    await flushPromises()

    expect(crumbs.items.map((c) => c.label)).toEqual([
      'Reports',
      'Detailed report',
      'Old, filtered view',
    ])
    // the ancestor crumb drops back to the unfiltered report
    expect(crumbs.items[1].to).toBe('/reports/detailed')
  })

  it('drops the view crumb once the report no longer matches any saved view', async () => {
    const wrapper = await mountReport({ route: { group: 'client' }, withSavedView: true })
    await pickSavedView(wrapper)
    await flushPromises()

    // any change to the report is a change away from the saved view; the view
    // is a Detailed one, so Overview is the change that actually differs
    await wrapper.find('[data-test="mode-overview"]').trigger('click')
    await flushPromises()

    expect(useBreadcrumbsStore().items.map((c) => c.label)).toEqual(['Reports', 'Detailed report'])
  })
})

describe('Report export', () => {
  it('exports the overview shape in overview mode and the entry shape in detailed mode', async () => {
    const wrapper = await mountReport({ route: { group: 'client' } })
    await wrapper.find('[data-test="report-export"]').trigger('click')
    expect(saveTextFileMock.mock.calls[0][0].split('\r\n')[0]).toContain('Group')

    const detailed = await mountReport({ route: { group: 'client', mode: 'detailed' } })
    await detailed.find('[data-test="report-export"]').trigger('click')
    expect(saveTextFileMock.mock.calls[1][0].split('\r\n')[0]).toContain('Note')
  })

  // The taskLinks store must actually be wired into the report's meta
  // index for the identifier to reach the export, not just resolvable in
  // isolation (see exportCsv.test.ts / meta.test.ts for the unit-level
  // coverage of the plumbing itself).
  it('carries a linked task identifier through to the Detailed CSV export', async () => {
    const wrapper = await mountReport({
      route: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z', mode: 'detailed' },
      withLinkedTask: true,
    })
    await wrapper.find('[data-test="report-export"]').trigger('click')
    const csv = saveTextFileMock.mock.calls[0][0] as string
    const lines = csv.split('\r\n')
    const identifierColumn = lines[0].split(',').indexOf('Identifier')
    expect(identifierColumn).toBeGreaterThan(-1)
    const linkedRow = lines.find((l) => l.includes('Fix the bug'))
    expect(linkedRow?.split(',')[identifierColumn]).toBe('ENG-42')
  })

  it('names the file after the range', async () => {
    // The expected filename is derived through localDateKey rather than a
    // hardcoded '2026-08-01'/'2026-08-31' pair, which only agree with these
    // UTC-midnight literals in zones no more than 0 hours behind UTC — in
    // any negative offset the literals land on the preceding local day.
    const from = '2026-08-01T00:00:00.000Z'
    const to = '2026-09-01T00:00:00.000Z'
    const lastIncluded = new Date(to)
    lastIncluded.setDate(lastIncluded.getDate() - 1)
    const expected = `${APP_SLUG}-report_${localDateKey(new Date(from))}_${localDateKey(lastIncluded)}.csv`

    const wrapper = await mountReport({ route: { from, to } })
    await wrapper.find('[data-test="report-export"]').trigger('click')
    expect(saveTextFileMock.mock.calls[0][1]).toBe(expected)
  })

  it('does not toast when the export dialog is cancelled', async () => {
    saveTextFileMock.mockResolvedValue(false)
    const wrapper = await mountReport({})
    await wrapper.find('[data-test="report-export"]').trigger('click')
    await flushPromises()
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('toasts a confirmation once the file is saved', async () => {
    const wrapper = await mountReport({})
    await wrapper.find('[data-test="report-export"]').trigger('click')
    await flushPromises()
    expect(toastSpy).toHaveBeenCalledWith('Report exported.')
  })

  it('toasts when the export fails instead of failing silently', async () => {
    saveTextFileMock.mockRejectedValue(new Error('disk full'))
    const wrapper = await mountReport({})
    await wrapper.find('[data-test="report-export"]').trigger('click')
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })
})
