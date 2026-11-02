import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises, type VueWrapper, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import { useDeviceStore } from '@/stores/device'
import type { TimeEntry } from '@/domain/types'
import TaskHistory from './TaskHistory.vue'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

/** Local wall-clock ISO, so the weekday under test never depends on the runner's tz. */
function localIso(y: number, m: number, d: number, h: number, min: number, s = 0): string {
  return new Date(y, m - 1, d, h, min, s).toISOString()
}

/** A finished entry credited its whole clock time, unless `over` says otherwise. */
function entry(over: Partial<TimeEntry> = {}): TimeEntry {
  const startTime = over.startTime ?? localIso(2026, 7, 1, 9, 0) // a Wednesday
  const endTime = over.endTime === undefined ? localIso(2026, 7, 1, 10, 0, 30) : over.endTime
  return {
    id: 'e1',
    taskId: 't1',
    note: '',
    startTime,
    endTime,
    durationMs: endTime ? Date.parse(endTime) - Date.parse(startTime) : 0,
    createdAt: startTime,
    updatedAt: startTime,
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
    ...over,
  }
}

/** A task with one finished entry of `ms`, plus that entry's history row. */
async function seed(ms: number, endIso: string) {
  const repo = await getRepository()
  const project = await repo.createProject({ name: 'Website', color: '#00ff00', workspaceId: 'w1' })
  const task = await repo.createTask({ projectId: project.id, title: 'Build' })
  const end = Date.parse(endIso)
  await repo.createEntry({
    taskId: task.id,
    startTime: new Date(end - ms).toISOString(),
    endTime: new Date(end).toISOString(),
  })
  return { taskId: task.id, entries: await repo.listEntriesByTask(task.id) }
}

/** Wall-clock ms still stored for a task. */
async function storedMs(taskId: string): Promise<number> {
  const repo = await getRepository()
  return (await repo.listEntriesByTask(taskId))
    .filter((e) => e.endTime !== null)
    .reduce((sum, e) => sum + (Date.parse(e.endTime as string) - Date.parse(e.startTime)), 0)
}

/** Click a row's duration, type `text`, press Enter. Returns the field. */
async function editDuration(wrapper: VueWrapper, rowSelector: string, text: string) {
  await wrapper.find(`${rowSelector} [data-test="duration-edit"]`).trigger('click')
  const input = wrapper.find('[data-test="duration-input"]')
  await input.setValue(text)
  await input.trigger('keyup.enter')
  return input
}

describe('TaskHistory', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    useSettingsStore().locale = 'en'
    // as the app does at start: an edit never waits on the first lookup
    await useDeviceStore().load()
  })
  afterEach(() => __setRepository(null))

  it('shows the weekday and the exact day total on a grouped row', () => {
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries: [entry()] } })

    const day = wrapper.find('[data-test="history-day"]')
    expect(day.find('[data-test="history-weekday"]').text()).toBe('Wed')
    expect(day.find('.entry-dur').text()).toBe('1h 0m 30s')
  })

  it('sums a day to the second across its entries', () => {
    const wrapper = mountAttached(TaskHistory, {
      props: {
        taskId: 't1',
        entries: [
          entry({ id: 'a' }), // 1h 0m 30s
          entry({
            id: 'b',
            startTime: localIso(2026, 7, 1, 14, 0),
            endTime: localIso(2026, 7, 1, 14, 0, 15),
          }),
        ],
      },
    })

    expect(wrapper.findAll('[data-test="history-day"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="history-day"] .entry-dur').text()).toBe('1h 0m 45s')
    expect(wrapper.find('[data-test="history-total"]').text()).toBe('1h 0m 45s')
  })

  it('shows the weekday, an hour:minute range and an exact duration per entry', async () => {
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries: [entry()] } })
    await wrapper.find('[data-test="history-toggle"]').trigger('click') // grouped → flat

    const row = wrapper.find('[data-test="history-entry"]')
    expect(row.find('[data-test="history-weekday"]').text()).toBe('Wed')
    expect(row.find('.entry-dur').text()).toBe('1h 0m 30s')
    // "9:00 AM–10:00 AM" in en (fmt.time, unpadded 12h — see useFormat.test.ts); the range
    // stays to the minute, seconds only in the duration
    expect(row.find('.entry-range').text()).toMatch(/9:00.*10:00/)
    expect(row.find('.entry-range').text()).not.toMatch(/:30/)
  })

  it('labels a running entry instead of giving it a duration', () => {
    const wrapper = mountAttached(TaskHistory, {
      props: { taskId: 't1', entries: [entry({ endTime: null })] },
    })
    expect(wrapper.find('[data-test="history-day"] .entry-running').exists()).toBe(true)
  })

  it('retimes a day from its total and reports the change', async () => {
    const { taskId, entries } = await seed(3_600_000, '2026-07-01T10:00:00.000Z')
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries } })

    await wrapper.find('[data-test="history-day"] [data-test="duration-edit"]').trigger('click')
    const input = wrapper.find('[data-test="duration-input"]')
    expect((input.element as HTMLInputElement).value).toBe('1h 0m 0s')

    await input.setValue('2h 30m')
    await input.trigger('keyup.enter')
    await flushPromises()

    expect(await storedMs(taskId)).toBe(9_000_000)
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })

  it('retimes a single entry without moving its start', async () => {
    const { taskId, entries } = await seed(3_600_000, '2026-07-01T10:00:00.000Z')
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries } })
    await wrapper.find('[data-test="history-toggle"]').trigger('click') // grouped → flat

    const input = await editDuration(wrapper, '[data-test="history-entry"]', '15m')
    expect(input.exists()).toBe(true)
    await flushPromises()

    const repo = await getRepository()
    const [stored] = await repo.listEntriesByTask(taskId)
    expect(stored.startTime).toBe('2026-07-01T09:00:00.000Z')
    expect(stored.endTime).toBe('2026-07-01T09:15:00.000Z')
  })

  it('deletes the entry when the time is set to zero', async () => {
    const { taskId, entries } = await seed(3_600_000, '2026-07-01T10:00:00.000Z')
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries } })

    await editDuration(wrapper, '[data-test="history-day"]', '0')
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.listEntriesByTask(taskId)).toHaveLength(0)
  })

  it('keeps unreadable text in the field and writes nothing', async () => {
    const { taskId, entries } = await seed(3_600_000, '2026-07-01T10:00:00.000Z')
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries } })

    await editDuration(wrapper, '[data-test="history-day"]', 'soon')
    await flushPromises()

    expect(wrapper.find('[data-test="duration-input"]').exists()).toBe(true) // still editing
    expect(await storedMs(taskId)).toBe(3_600_000)
    expect(wrapper.emitted('changed')).toBeFalsy()
  })

  it('cancels on Escape', async () => {
    const { taskId, entries } = await seed(3_600_000, '2026-07-01T10:00:00.000Z')
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries } })

    await wrapper.find('[data-test="history-day"] [data-test="duration-edit"]').trigger('click')
    await wrapper.find('[data-test="duration-input"]').setValue('9h')
    await wrapper.find('[data-test="duration-input"]').trigger('keydown.esc')
    await flushPromises()

    expect(wrapper.find('[data-test="duration-edit"]').exists()).toBe(true)
    expect(await storedMs(taskId)).toBe(3_600_000)
  })

  it('offers no editing while the row is still running', async () => {
    const wrapper = mountAttached(TaskHistory, {
      props: { taskId: 't1', entries: [entry({ endTime: null })] },
    })
    expect(wrapper.find('[data-test="duration-edit"]').exists()).toBe(false)

    await wrapper.find('[data-test="history-toggle"]').trigger('click') // grouped → flat
    expect(wrapper.find('[data-test="duration-edit"]').exists()).toBe(false)
  })

  it('renders totals and times in the chosen formats', async () => {
    const settings = useSettingsStore()
    settings.durationFormat = 'clock'
    settings.timeFormat = '24h'
    settings.locale = 'en'
    const { entries } = await seed(3_630_000, localIso(2026, 7, 1, 10, 0, 30))
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries } })
    await flushPromises()
    await wrapper.find('[data-test="history-toggle"]').trigger('click') // grouped → flat, so
    // the entry range (a time-of-day) is on screen alongside the duration
    expect(wrapper.text()).toContain('1:00:30')
    expect(wrapper.text()).toContain('10:00') // the entry's end, in 24h
    expect(wrapper.text()).not.toMatch(/[AP]M/)
  })

  it('adds time for any day, and tells the host', async () => {
    const { taskId } = await seed(3_600_000, localIso(2026, 7, 1, 10, 0))
    const wrapper = mountAttached(TaskHistory, { props: { taskId, entries: [] } })

    await wrapper.find('[data-test="history-add"]').trigger('click')
    await wrapper.find('[data-test="add-time-day"]').setValue('2026-06-15')
    await wrapper.find('[data-test="duration-field"]').setValue('1h 30m')
    await wrapper.find('[data-test="add-time-form"]').trigger('submit')
    await flushPromises()

    const added = (await (await getRepository()).listEntriesByTask(taskId)).find(
      (e) => e.startTime === localIso(2026, 6, 15, 9, 0),
    )
    expect(added?.endTime).toBe(localIso(2026, 6, 15, 10, 30))
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(wrapper.find('[data-test="add-time-form"]').exists()).toBe(false)
  })

  it('says so when the duration cannot be read, and adds nothing', async () => {
    const { taskId } = await seed(3_600_000, localIso(2026, 7, 1, 10, 0))
    const wrapper = mountAttached(TaskHistory, { props: { taskId, entries: [] } })

    await wrapper.find('[data-test="history-add"]').trigger('click')
    const field = wrapper.find('[data-test="duration-field"]')
    await field.setValue('lots')
    await field.trigger('keydown', { key: 'Enter' })
    await wrapper.find('[data-test="add-time-form"]').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-test="duration-error"]').text()).toContain('not a duration')
    expect(await storedMs(taskId)).toBe(3_600_000)
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('deletes an entry only once the user confirms', async () => {
    const { taskId, entries } = await seed(3_600_000, localIso(2026, 7, 1, 10, 0))
    const wrapper = mountAttached(TaskHistory, {
      props: { taskId, entries },
      attachTo: document.body,
    })
    await wrapper.find('[data-test="history-toggle"]').trigger('click') // grouped → flat

    await wrapper.find('[data-test="history-entry"] [data-test="history-delete"]').trigger('click')
    expect(wrapper.find('[data-test="confirm-dialog"]').text()).toContain('1h 0m')
    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    await flushPromises()
    expect(await storedMs(taskId)).toBe(3_600_000)

    await wrapper.find('[data-test="history-entry"] [data-test="history-delete"]').trigger('click')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(await storedMs(taskId)).toBe(0)
    expect(wrapper.emitted('changed')).toHaveLength(1)
    wrapper.unmount()
  })

  it("deletes all of a day's entries from its grouped row", async () => {
    const { taskId } = await seed(3_600_000, localIso(2026, 7, 1, 10, 0))
    const repo = await getRepository()
    await repo.createEntry({
      taskId,
      startTime: localIso(2026, 7, 1, 14, 0),
      endTime: localIso(2026, 7, 1, 14, 30),
    })
    const entries = await repo.listEntriesByTask(taskId)
    const wrapper = mountAttached(TaskHistory, { props: { taskId, entries } })

    await wrapper.find('[data-test="history-day"] [data-test="history-delete"]').trigger('click')
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    expect(await storedMs(taskId)).toBe(0)
  })

  it('offers no delete for a running entry', async () => {
    const wrapper = mountAttached(TaskHistory, {
      props: { taskId: 't1', entries: [entry({ endTime: null })] },
    })
    expect(wrapper.find('[data-test="history-delete"]').exists()).toBe(false)
    await wrapper.find('[data-test="history-toggle"]').trigger('click')
    expect(wrapper.find('[data-test="history-delete"]').exists()).toBe(false)
  })

  it('shows what a shared entry credits, not its clock time, and says it is shared', async () => {
    // an hour on the clock beside another timer: 30 minutes credited
    const shared = entry({ durationMs: 1_800_000 })
    const wrapper = mountAttached(TaskHistory, { props: { taskId: 't1', entries: [shared] } })

    expect(wrapper.find('[data-test="history-total"]').text()).toBe('30m 0s')
    expect(wrapper.find('[data-test="history-day"] .entry-dur').text()).toBe('30m 0s')
    await wrapper.find('[data-test="history-toggle"]').trigger('click') // grouped → flat
    expect(wrapper.find('[data-test="history-entry"] .entry-dur').text()).toBe('30m 0s')
    expect(wrapper.find('[data-test="history-shared"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('1h')
  })

  it('credits a shared entry exactly what is typed, even its clock length', async () => {
    const { taskId, entries } = await seed(3_600_000, localIso(2026, 7, 1, 10, 0))
    const repo = await getRepository()
    const shared = await repo.setEntryDuration(entries[0].id, 1_800_000, 'device-a')
    const wrapper = mountAttached(TaskHistory, { props: { taskId, entries: [shared] } })

    await editDuration(wrapper, '[data-test="history-day"]', '1h')
    await flushPromises()

    const [after] = await repo.listEntriesByTask(taskId)
    expect(after.durationMs).toBe(3_600_000)
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })
})
