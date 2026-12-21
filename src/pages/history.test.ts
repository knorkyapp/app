import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount as baseMount, flushPromises } from '@vue/test-utils'
import { withTestRouter } from '@/components/ui/routerTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { i18n } from '@/i18n'
import History from './history.vue'

// the page keeps its range and filters in the address
const mount = withTestRouter(baseMount)

async function seed() {
  const repo = await getRepository()
  const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
  const proj = await repo.createProject({
    name: 'Website',
    color: '#00ff00',
    clientId: cust.id,
    workspaceId: 'w1',
  })
  const task = await repo.createTask({ projectId: proj.id, title: 'Build' })
  const e = await repo.startTimer(task.id, 'work', 'test-device')
  await repo.stopTimer(e.id, 0)
  return { cust, proj, task }
}

describe('History page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('lists an enriched entry (task · project · client)', async () => {
    await seed()
    const wrapper = mount(History, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const text = wrapper.find('[data-test="history-list"]').text()
    expect(text).toContain('Build')
    expect(text).toContain('Website')
    expect(text).toContain('Acme')
  })

  it('deletes an entry', async () => {
    await seed()
    const wrapper = mount(History, { global: { plugins: [createPinia()] } })
    await flushPromises()
    await wrapper.find('[data-test="delete"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="history-list"]').text()).not.toContain('Build')
  })
})

/**
 * The entry these use carries seconds and milliseconds, like every
 * timer-created entry does, and a duration that is deliberately *not*
 * `end - start`: under parallel tracking `stopTimer` banks an hour of wall
 * clock as half an hour of credited time. Both details matter. The inline
 * editor renders the timestamps through the minute-precision
 * `isoToLocalInput`, so a form that naively submitted its time fields would
 * write two different timestamps and a recomputed `duration_ms`, doubling the
 * credited, and therefore invoiced, time of any parallel-tracked entry.
 */
async function seedBanked() {
  const repo = await getRepository()
  const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
  const proj = await repo.createProject({
    name: 'Website',
    color: '#00ff00',
    clientId: cust.id,
    workspaceId: 'w1',
  })
  const task = await repo.createTask({ projectId: proj.id, title: 'Build' })
  // today, so the page's default range (this week -> today) includes it
  const today = new Date()
  const at = (h: number, m: number, s: number, ms: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, m, s, ms).toISOString()
  const created = await repo.createEntry({
    taskId: task.id,
    startTime: at(8, 0, 13, 456),
    endTime: at(9, 0, 47, 123),
    note: 'teh report',
  })
  const entry = await repo.setEntryDuration(created.id, 1_800_000, 'test-device')
  return { repo, task, entry }
}

async function openEditor() {
  const wrapper = mount(History, { global: { plugins: [createPinia()] } })
  await flushPromises()
  const edit = wrapper.findAll('button').find((b) => b.text() === 'Edit')
  if (!edit) throw new Error('no Edit button rendered')
  await edit.trigger('click')
  await flushPromises()
  return wrapper
}

describe('History page: inline entry editor', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('shows the credited time of a shared entry, not its clock time', async () => {
    await seedBanked()
    const wrapper = mount(History, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const text = wrapper.find('[data-test="history-list"]').text()
    expect(text).toContain('30m 0s')
    expect(text).not.toContain('1h 0m')
  })

  it('a note-only save leaves both timestamps and the banked duration alone', async () => {
    const { repo, task, entry } = await seedBanked()
    const wrapper = await openEditor()

    await wrapper.find('form.edit input[placeholder="Note"]').setValue('the report')
    await wrapper.find('form.edit').trigger('submit')
    await flushPromises()

    const [saved] = await repo.listEntriesByTask(task.id)
    expect(saved.note).toBe('the report')
    expect(saved.startTime).toBe(entry.startTime)
    expect(saved.endTime).toBe(entry.endTime)
    expect(saved.durationMs).toBe(1_800_000)
  })

  it('a real retime does move the timestamps and recompute the duration', async () => {
    const { repo, task, entry } = await seedBanked()
    const wrapper = await openEditor()

    // the other direction: the user actually types in the end field
    const end = wrapper.find('form.edit input[aria-label="End"]')
    const typed = `${(end.element as HTMLInputElement).value.slice(0, 11)}10:30`
    await end.setValue(typed)
    await wrapper.find('form.edit').trigger('submit')
    await flushPromises()

    const [saved] = await repo.listEntriesByTask(task.id)
    expect(saved.startTime).toBe(entry.startTime) // still untouched
    expect(saved.endTime).toBe(new Date(typed).toISOString())
    expect(saved.durationMs).toBe(Date.parse(saved.endTime!) - Date.parse(saved.startTime))
    expect(saved.durationMs).not.toBe(1_800_000)
  })

  it('task select lists no to-dos', async () => {
    const { repo, task } = await seedBanked()
    await repo.createTask({ projectId: task.projectId, title: 'Sweep', taskType: 'todo' })
    const wrapper = await openEditor()
    const options = wrapper
      .findAll('form.edit select[aria-label="Task"] option')
      .map((o) => o.text())
    expect(options).toEqual(['Build'])
  })

  it('a task reassignment is saved without rewriting the times', async () => {
    // exercises the baseline argument: were `patch` passed as its own
    // baseline, nothing would be written at all
    const { repo, task, entry } = await seedBanked()
    const other = await repo.createTask({ projectId: task.projectId, title: 'Review' })
    const wrapper = await openEditor()

    await wrapper.find('form.edit select[aria-label="Task"]').setValue(other.id)
    await wrapper.find('form.edit').trigger('submit')
    await flushPromises()

    const [saved] = await repo.listEntriesByTask(other.id)
    expect(saved.id).toBe(entry.id)
    expect(saved.startTime).toBe(entry.startTime)
    expect(saved.durationMs).toBe(1_800_000)
  })
})

describe('History page: in German', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    i18n.global.locale.value = 'de'
  })
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('labels the entry editor in the app language', async () => {
    await seedBanked()
    const wrapper = mount(History, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const edit = wrapper.findAll('button').find((b) => b.text() === i18n.global.t('common.edit'))
    await edit!.trigger('click')
    await flushPromises()

    const labels = wrapper
      .findAll('form.edit [aria-label]')
      .map((el) => el.attributes('aria-label'))
    expect(labels).toEqual(expect.arrayContaining(['Beginn', 'Ende', 'Aufgabe']))
  })
})
