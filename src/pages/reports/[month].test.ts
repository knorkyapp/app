import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { localDateKey } from '@/utils/contributions'
import Report from './[month].vue'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

vi.mock('@/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/storage')>()),
  isTauri: () => tauriEnabled,
}))
let tauriEnabled = false

// Stub the credential store so nothing reaches the Tauri bridge, which jsdom
// does not have. The invoice itself is a page of its own, tested in
// pages/invoice/[client]/[month].test.ts.
vi.mock('@/integrations/secrets', () => ({
  getSecret: vi.fn().mockResolvedValue(null),
  SecretUnavailableError: class extends Error {},
}))

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/reports/:month', component: Report },
    { path: '/reports/detailed', component: { template: '<div />' } },
    { path: '/invoice/:client/:month', component: { template: '<div />' } },
    { path: '/reports', component: { template: '<div />' } },
    { path: '/clients', component: { template: '<div />' } },
    { path: '/', component: { template: '<div />' } },
  ],
})

async function seedClient(
  name: string,
  taskTitle: string,
  projectName: string,
  hours: number,
  rateCents = 0,
  issue?: { source: 'linear' | 'github'; externalId: string; identifier: string; url: string },
) {
  const repo = await getRepository()
  // A real workspace, not a bare id: `useDashboardStats`'s `metaOf` drops a
  // task whose workspace does not resolve, same as `buildMetaIndex`.
  const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
  const cust = await repo.createClient({
    name,
    color: '#ff0000',
    hourlyRateCents: rateCents,
    workspaceId: ws.id,
  })
  const proj = await repo.createProject({
    name: projectName,
    color: '#00ff00',
    clientId: cust.id,
    workspaceId: ws.id,
  })
  const task = issue
    ? await repo.createTaskFromIssue({ projectId: proj.id, title: taskTitle }, issue)
    : await repo.createTask({ projectId: proj.id, title: taskTitle })
  await repo.createEntry({
    taskId: task.id,
    startTime: new Date('2026-07-10T09:00:00').toISOString(),
    endTime: new Date(`2026-07-10T${String(9 + hours).padStart(2, '0')}:00:00`).toISOString(),
    note: '',
  })
  return cust
}

async function mountReport(path: string, pinia: Pinia) {
  await router.push(path)
  await router.isReady()
  const wrapper = mountAttached(Report, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('Month report page', () => {
  let pinia: Pinia
  let writeText: ReturnType<typeof vi.fn>
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  it('renders a per-client table with task, project subline, worked and total', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)

    const tables = wrapper.findAll('[data-test="report-table"]')
    expect(tables).toHaveLength(1)
    const text = tables[0].text()
    expect(text).toContain('Acme')
    expect(text).toContain('Build login')
    expect(text).not.toContain('Website') // project subline hidden by default
    expect(wrapper.find('[data-test="report-row"]').text()).toContain('2h 0m')
    expect(wrapper.find('[data-test="report-total"]').text()).toContain('2h 0m')
    // one copy button leading the task name, one after the worked time, one after the amount
    expect(wrapper.find('[data-test="report-row"]').findAll('[data-test="copy-btn"]')).toHaveLength(
      3,
    )
  })

  it('cycles the Aufwand time format from the column header (hm → clock → decimal → hm)', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    const header = () => wrapper.get('[data-test="worked-header"]')
    const value = () => wrapper.find('[data-test="worked-value"]')
    expect(value().text()).toBe('2h 0m')
    await header().trigger('click')
    expect(value().text()).toBe('2:00')
    await header().trigger('click')
    expect(value().text()).toMatch(/^2[.,]00$/) // decimal, locale separator
    await header().trigger('click')
    expect(value().text()).toBe('2h 0m') // wraps around
  })

  it('does not switch the format when the time itself is clicked', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    await wrapper.get('[data-test="worked-value"]').trigger('click')
    expect(wrapper.get('[data-test="worked-value"]').text()).toBe('2h 0m')
    await wrapper.get('[data-test="report-total"]').trigger('click')
    expect(wrapper.get('[data-test="worked-value"]').text()).toBe('2h 0m')
  })

  it('copies the report as CSV (header + a row per task)', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    await wrapper.find('[data-test="copy-csv"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledTimes(1)
    const csv = writeText.mock.calls[0][0] as string
    const lines = csv.split('\r\n')
    expect(lines[0].split(',')).toHaveLength(5) // Client,Project,Issue,Task,Worked header
    expect(lines[1]).toBe('Acme,Website,,Build login,2h 0m') // empty issue cell, hm format
  })

  it('shows earned money in the total row', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2, 10_000) // 100/h × 2h = 200
    const wrapper = await mountReport('/reports/2026-07', pinia)
    expect(wrapper.find('[data-test="report-earned"]').text()).toContain('200')
  })

  it('toggles the project subline on and off', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    expect(wrapper.text()).not.toContain('Website') // hidden by default
    await wrapper.find('[data-test="toggle-projects"]').setValue(true)
    expect(wrapper.text()).toContain('Website')
    await wrapper.find('[data-test="toggle-projects"]').setValue(false)
    expect(wrapper.text()).not.toContain('Website')
  })

  it('opens the task sidebar when a task is clicked', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    expect(wrapper.find('[data-test="task-drawer"]').exists()).toBe(false)
    await wrapper.find('[data-test="report-task-open"]').trigger('click')
    await flushPromises()
    const drawer = wrapper.find('[data-test="task-drawer"]')
    expect(drawer.exists()).toBe(true)
    // the title renders as plain text (click-to-edit)
    expect(drawer.find('[data-test="drawer-title"]').text()).toBe('Build login')
  })

  it('drops time deleted in the task sidebar from the report', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    await wrapper.find('[data-test="report-task-open"]').trigger('click')
    await flushPromises()

    const drawer = wrapper.find('[data-test="task-drawer"]')
    if (drawer.find('[data-test="history-toggle"]').exists())
      await drawer.find('[data-test="history-toggle"]').trigger('click')
    await drawer.find('[data-test="history-delete"]').trigger('click')
    await flushPromises()
    const ok = wrapper.find('[data-test="confirm-ok"]')
    if (ok.exists()) await ok.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="report-empty"]').exists()).toBe(true)
  })

  it('stacks the linked issue id above the task title, with a copy button', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2, 0, {
      source: 'linear',
      externalId: 'iss-1',
      identifier: 'ENG-42',
      url: 'https://linear.app/x/issue/ENG-42',
    })
    await seedClient('Globex', 'Unlinked work', 'API', 1)
    const w = await mountReport('/reports/2026-07', pinia)

    // only the linked task carries an issue line, and it shares the title's cell
    const ids = w.findAll('[data-test="report-issue"]')
    expect(ids.map((n) => n.text())).toEqual(['ENG-42'])
    const cell = ids[0].element.closest('td')
    expect(cell?.textContent).toContain('Build login')

    const copyBtn = ids[0].get('[data-test="copy-btn"]')
    expect(ids[0].element.firstElementChild).toBe(copyBtn.element) // leads the id
    await copyBtn.trigger('click')
    expect(writeText).toHaveBeenCalledWith('ENG-42')
  })

  it('leads the task name with its copy button', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const w = await mountReport('/reports/2026-07', pinia)
    const title = w.get('[data-test="report-task-open"]')
    const line = title.element.closest('.title-cell')
    const copy = line?.querySelector('[data-test="copy-btn"]')
    expect(copy).toBeTruthy()
    expect(line?.firstElementChild).toBe(copy) // leads the title, not trails it
    await w.get('.title-cell > [data-test="copy-btn"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith('Build login')
  })

  it('copies the amount from a button after the amount', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2, 10_000) // 100/h × 2h = 200
    const w = await mountReport('/reports/2026-07', pinia)
    const cell = w.get('[data-test="report-row-amount"]')
    const amount = cell.get('[data-test="amount-value"]').text()
    const copy = cell.element.querySelector('.amount-cell')?.lastElementChild
    expect(copy).toBe(cell.get('[data-test="copy-btn"]').element) // follows the value
    await cell.get('[data-test="copy-btn"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith(amount)
  })

  it('includes the issue id in the CSV', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2, 0, {
      source: 'github',
      externalId: '17',
      identifier: '#17',
      url: 'https://github.com/a/b/issues/17',
    })
    const w = await mountReport('/reports/2026-07', pinia)
    await w.get('[data-test="copy-csv"]').trigger('click')
    const csv = writeText.mock.calls[0][0] as string
    expect(csv.split(/\r\n/)[1]).toContain('#17')
  })

  it('does not show the CSV button when the month is empty', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-01', pinia)
    expect(wrapper.find('[data-test="copy-csv"]').exists()).toBe(false)
  })

  it('shows an empty state for a month with no tracked tasks', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-01', pinia)
    expect(wrapper.find('[data-test="report-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="report-table"]')).toHaveLength(0)
  })

  it('scopes to a single client via the ?client query', async () => {
    const acme = await seedClient('Acme', 'Build login', 'Website', 2)
    await seedClient('Globex', 'Deploy', 'API', 3)

    const all = await mountReport('/reports/2026-07', pinia)
    expect(all.findAll('[data-test="report-table"]')).toHaveLength(2)

    const scoped = await mountReport(`/reports/2026-07?client=${acme.id}`, pinia)
    const tables = scoped.findAll('[data-test="report-table"]')
    expect(tables).toHaveLength(1)
    expect(tables[0].text()).toContain('Acme')
    expect(tables[0].text()).not.toContain('Globex')
  })

  // A project rate takes precedence over the client rate. This page and the
  // flexible report bill the same month, so both must resolve it the same way.
  it('bills a project rate rather than falling through to the client rate', async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const client = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      hourlyRateCents: 6000,
      workspaceId: ws.id,
    })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: client.id,
      workspaceId: ws.id,
      hourlyRateCents: 9000,
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build login' })
    await repo.createEntry({
      taskId: task.id,
      startTime: new Date('2026-07-10T09:00:00').toISOString(),
      endTime: new Date('2026-07-10T10:00:00').toISOString(),
      note: '',
    })

    const wrapper = await mountReport('/reports/2026-07', pinia)
    // one hour at the project's 90.00, not the client's 60.00
    const earned = wrapper.find('[data-test="report-earned"]').text()
    expect(earned).toContain('90')
    expect(earned).not.toContain('60')
  })

  it("leads back to the client's Reports through the trail", async () => {
    const acme = await seedClient('Acme', 'Build login', 'Website', 2)
    await mountReport(`/reports/2026-07?client=${acme.id}`, pinia)
    const reports = useBreadcrumbsStore().items.find((c) => c.label === 'Reports')
    expect(reports?.to).toBe(`/reports?client=${acme.id}`)
  })

  it('leads back to all Reports without a client', async () => {
    await mountReport('/reports/2026-07', pinia)
    expect(useBreadcrumbsStore().items[0]).toMatchObject({ label: 'Reports', to: '/reports' })
  })

  it('hands the month and client scope to the flexible report', async () => {
    const acme = await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport(`/reports/2026-07?client=${acme.id}`, pinia)
    const push = vi.spyOn(router, 'push')

    await wrapper.find('[data-test="open-flexible"]').trigger('click')

    const call = push.mock.calls[0][0] as { path: string; query: Record<string, string> }
    expect(call.path).toBe('/reports/detailed')
    expect(call.query.group).toBe('client')
    expect(call.query.clients).toBe(acme.id)
    // the same local month the page is showing, so the numbers carry over
    expect(localDateKey(new Date(call.query.from))).toBe('2026-07-01')
    expect(localDateKey(new Date(call.query.to))).toBe('2026-08-01')
  })

  it('offers the flexible report even when the month is empty', async () => {
    await seedClient('Acme', 'Build login', 'Website', 2)
    const wrapper = await mountReport('/reports/2026-01', pinia)
    expect(wrapper.find('[data-test="report-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="open-flexible"]').exists()).toBe(true)
  })
})

describe('invoice export', () => {
  beforeEach(() => {
    tauriEnabled = true
  })
  afterEach(() => {
    tauriEnabled = false
  })

  it('offers a Create invoice button on each client card', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    await seedClient('Acme', 'Build the thing', 'P', 2, 9500)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    expect(wrapper.find('[data-test="create-invoice"]').exists()).toBe(true)
  })

  it("opens the invoice page for the card's client and this month", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const acme = await seedClient('Acme', 'Build the thing', 'P', 2, 9500)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    await wrapper.find('[data-test="create-invoice"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(`/invoice/${acme.id}/2026-07`)
  })

  it('hides the button in the browser build, where no key can be stored', async () => {
    tauriEnabled = false
    const pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    await seedClient('Acme', 'Build the thing', 'P', 2, 9500)
    const wrapper = await mountReport('/reports/2026-07', pinia)
    expect(wrapper.find('[data-test="create-invoice"]').exists()).toBe(false)
  })
})
