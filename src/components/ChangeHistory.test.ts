import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useDeviceStore } from '@/stores/device'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore, type ChangeRecord, type SyncStatusView } from '@/stores/sync'
import { i18n } from '@/i18n'
import ChangeHistory from './ChangeHistory.vue'

function record(over: Partial<ChangeRecord>): ChangeRecord {
  return {
    seq: 1,
    deviceId: 'me',
    operation: 'PATCH',
    status: 'applied',
    changed: {},
    previous: {},
    clientTime: null,
    appliedAt: '2026-09-28T10:00:00.000Z',
    ...over,
  }
}

function setup(records: ChangeRecord[] | Error, opts: { signedIn?: boolean; state?: string } = {}) {
  setActivePinia(createPinia())
  useSettingsStore().dateFormat = 'iso'
  const account = useAccountStore()
  if (opts.signedIn !== false) account.account = { subject: 'u1' } as never
  useDeviceStore().id = 'me'
  const sync = useSyncStore()
  sync.status = { state: opts.state ?? 'online' } as SyncStatusView
  const history = vi.fn(async () => {
    if (records instanceof Error) throw records
    return records
  })
  sync.history = history
  const wrapper = mount(ChangeHistory, { props: { table: 'tasks', rowId: 't1' } })
  return { wrapper, history }
}

async function open(wrapper: ReturnType<typeof setup>['wrapper']) {
  await wrapper.find('[data-test="change-history-toggle"]').trigger('click')
  await flushPromises()
}

describe('ChangeHistory', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('leaves out the id of the note a to-do was made from', async () => {
    const { wrapper } = setup([
      record({
        operation: 'PUT',
        previous: null,
        changed: { title: 'Call Anna', note_id: 'NOTE-ID-CANARY' },
      }),
    ])
    await open(wrapper)
    const text = wrapper.get('[data-test="change-row"]').text()
    expect(text).toContain('Call Anna')
    expect(text).not.toContain('note_id')
    expect(text).not.toContain('NOTE-ID-CANARY')
  })

  it('lists edits as the server returned them, newest first, with readable fields and from/to values', async () => {
    const { wrapper, history } = setup([
      record({
        seq: 2,
        deviceId: 'other',
        changed: { title: 'New name', done: 1 },
        previous: { title: 'Old name', done: 0 },
      }),
      record({ seq: 1, changed: { estimate_minutes: 90 }, previous: { estimate_minutes: null } }),
    ])
    expect(history).not.toHaveBeenCalled() // collapsed: nothing fetched yet
    await open(wrapper)
    expect(history).toHaveBeenCalledWith('tasks', 't1')

    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.text()).toContain('another device')
    expect(rows[0]!.text()).toContain('Title')
    expect(rows[0]!.text()).toContain('Old name')
    expect(rows[0]!.text()).toContain('New name')
    expect(rows[0]!.text()).toContain('Done')
    expect(rows[0]!.text()).not.toContain('title')
    expect(rows[1]!.text()).toContain('this device')
    expect(rows[1]!.text()).toContain('Estimate')
    expect(rows[1]!.text()).toContain('empty')
    expect(rows[1]!.text()).toContain('1h 30m')
  })

  it('names the AI assistant as the author of a change it made', async () => {
    const { wrapper } = setup([
      record({ deviceId: 'ai-assistant', changed: { title: 'B' }, previous: { title: 'A' } }),
    ])
    await open(wrapper)
    const row = wrapper.find('[data-test="change-row"]')
    expect(row.find('.who').text()).toBe('AI assistant')
  })

  it('names the AI assistant in German', async () => {
    i18n.global.locale.value = 'de'
    const { wrapper } = setup([
      record({ deviceId: 'ai-assistant', changed: { title: 'B' }, previous: { title: 'A' } }),
    ])
    await open(wrapper)
    expect(wrapper.find('[data-test="change-row"] .who').text()).toBe('KI-Assistent')
  })

  it('falls back to the column name for a field it has no label for', async () => {
    const { wrapper } = setup([
      record({ changed: { mystery_col: 'x' }, previous: { mystery_col: 'y' } }),
    ])
    await open(wrapper)
    expect(wrapper.text()).toContain('mystery_col')
  })

  it('says it needs a connection, not an error, when the fetch fails', async () => {
    const { wrapper } = setup(new Error('offline'))
    await open(wrapper)
    expect(wrapper.find('[data-test="change-history-offline"]').text()).toBe('Needs a connection')
    expect(wrapper.find('[data-test="change-row"]').exists()).toBe(false)
  })

  it('words a cascade as deleted because its parent was, and a refusal as refused', async () => {
    const { wrapper } = setup([
      record({ seq: 3, status: 'rejected', changed: { title: 'x' }, previous: { title: 'y' } }),
      record({
        seq: 2,
        status: 'cascade',
        changed: { deleted_at: 'now' },
        previous: { deleted_at: null },
      }),
      record({ seq: 1, status: 'ignored', changed: { title: 'stale' }, previous: { title: 'a' } }),
    ])
    await open(wrapper)
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(2) // ignored is omitted
    expect(rows[0]!.text()).toContain('Refused by the server')
    expect(rows[1]!.text()).toContain('Deleted because what it belonged to was deleted')
    expect(rows[1]!.find('[data-test="change-line"]').exists()).toBe(false)
  })

  it('joins the issue link’s status changes to the task’s, in words', async () => {
    setActivePinia(createPinia())
    useSettingsStore().dateFormat = 'iso'
    useAccountStore().account = { subject: 'u1' } as never
    useDeviceStore().id = 'me'
    const sync = useSyncStore()
    sync.status = { state: 'online' } as SyncStatusView
    sync.history = vi.fn(async (table: string) =>
      table === 'task_links'
        ? [
            record({
              seq: 5,
              changed: { status: 'done', status_name: 'merged' },
              previous: { status: 'inProgress', status_name: 'open' },
            }),
            // made when the task was linked: nothing about its state
            record({
              seq: 1,
              operation: 'PUT',
              changed: { url: 'https://x', identifier: 'web#1' },
              previous: null,
            }),
          ]
        : [record({ seq: 3, changed: { title: 'Renamed' }, previous: { title: 'Old' } })],
    )
    i18n.global.locale.value = 'de'
    const wrapper = mount(ChangeHistory, {
      props: { table: 'tasks', rowId: 't1', links: [{ rowId: 't1:github', source: 'github' }] },
    })
    await open(wrapper)

    expect(sync.history).toHaveBeenCalledWith('task_links', 't1:github')
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Issue-Status')
    expect(rows[0].text()).toContain('Offen')
    expect(rows[0].text()).toContain('Gemergt')
    expect(rows[1].text()).toContain('Renamed')
  })

  function linkedSetup(linkHistory: () => Promise<ReturnType<typeof record>[]>) {
    setActivePinia(createPinia())
    useSettingsStore().dateFormat = 'iso'
    useAccountStore().account = { subject: 'u1' } as never
    useDeviceStore().id = 'me'
    const sync = useSyncStore()
    sync.status = { state: 'online' } as SyncStatusView
    sync.history = vi.fn(async (table: string) =>
      table === 'task_links'
        ? linkHistory()
        : [record({ seq: 3, changed: { title: 'Renamed' }, previous: { title: 'Old' } })],
    )
    return mount(ChangeHistory, {
      props: { table: 'tasks', rowId: 't1', links: [{ rowId: 't1:github', source: 'github' }] },
    })
  }

  // the link's states are extra: the task's own history loaded fine
  it('joins the status changes of every link, Linear’s and GitHub’s', async () => {
    setActivePinia(createPinia())
    useAccountStore().account = { subject: 'u1' } as never
    useDeviceStore().id = 'me'
    const sync = useSyncStore()
    sync.status = { state: 'online' } as SyncStatusView
    sync.history = vi.fn(async (table: string, rowId: string) =>
      table === 'task_links'
        ? [
            record({
              seq: rowId === 't1:linear' ? 7 : 5,
              changed: { status: 'done', status_name: 'Done' },
              previous: { status: 'todo', status_name: 'Todo' },
            }),
          ]
        : [],
    )
    const wrapper = mount(ChangeHistory, {
      props: {
        table: 'tasks',
        rowId: 't1',
        links: [
          { rowId: 't1:linear', source: 'linear' },
          { rowId: 't1:github', source: 'github' },
        ],
      },
    })
    await open(wrapper)

    expect(sync.history).toHaveBeenCalledWith('task_links', 't1:linear')
    expect(sync.history).toHaveBeenCalledWith('task_links', 't1:github')
    expect(wrapper.findAll('[data-test="change-row"]')).toHaveLength(2)
  })

  it('shows the task’s own history when the link’s cannot be read', async () => {
    const wrapper = linkedSetup(async () => {
      throw new Error('unknown table')
    })
    await open(wrapper)
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('Renamed')
  })

  // every device with the client open stores the same change it read
  it('shows a status change several devices stored once', async () => {
    const step = { changed: { status: 'done', status_name: 'merged' } }
    const previous = { status: 'inProgress', status_name: 'open' }
    const wrapper = linkedSetup(async () => [
      record({ seq: 6, ...step, previous, deviceId: 'other' }),
      record({ seq: 5, ...step, previous }),
    ])
    await open(wrapper)
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Merged')
    expect(rows[1].text()).toContain('Renamed')
  })

  // what the server really logs for the second device: the row as it then
  // was, so its "before" already is the new state
  it('shows a status change once when another device stored it after it was made', async () => {
    const step = { changed: { status: 'done', status_name: 'merged' } }
    const wrapper = linkedSetup(async () => [
      record({ seq: 6, ...step, previous: { status: 'done', status_name: 'merged' } }),
      record({ seq: 5, ...step, previous: { status: 'inProgress', status_name: 'open' } }),
    ])
    await open(wrapper)
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Open')
    expect(rows[0].text()).toContain('Merged')
    expect(rows[1].text()).toContain('Renamed')
  })

  it('is hidden when signed out', () => {
    const { wrapper } = setup([], { signedIn: false })
    expect(wrapper.find('[data-test="change-history"]').exists()).toBe(false)
  })

  it('is hidden when sync is off', () => {
    const { wrapper } = setup([], { state: 'off' })
    expect(wrapper.find('[data-test="change-history"]').exists()).toBe(false)
  })
  it('formats money and durations, shows a created row without a from, and words a delete', async () => {
    const { wrapper } = setup([
      record({
        seq: 3,
        operation: 'DELETE',
        changed: { deleted_at: '2026-09-28T10:00:00.000Z' },
        previous: { deleted_at: null },
      }),
      record({
        seq: 2,
        changed: { hourly_rate_cents: 12550 },
        previous: { hourly_rate_cents: 10000 },
      }),
      record({
        seq: 1,
        operation: 'PUT',
        changed: { title: 'Fresh', estimate_minutes: 45 },
        previous: null,
      }),
    ])
    await open(wrapper)
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows[0]!.find('[data-test="change-text"]').text()).toBe('Deleted')
    expect(rows[1]!.text()).toMatch(/100[.,]00/)
    expect(rows[1]!.text()).toMatch(/125[.,]50/)
    expect(rows[2]!.text()).toContain('Fresh')
    expect(rows[2]!.text()).toContain('45m')
    expect(rows[2]!.find('.from').exists()).toBe(false)
  })

  it('names a task type and a project default in words, not as stored', async () => {
    const { wrapper } = setup([
      record({
        seq: 2,
        changed: { default_task_type: 'todo' },
        previous: { default_task_type: 'timed' },
      }),
      record({ seq: 1, operation: 'PUT', changed: { task_type: 'todo' }, previous: null }),
    ])
    await open(wrapper)
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows[0]!.text()).toContain('New tasks')
    expect(rows[0]!.text()).toContain('Timed')
    expect(rows[0]!.text()).toContain('To-do')
    expect(rows[0]!.text()).not.toContain('timed')
    expect(rows[1]!.text()).toContain('Type')
    expect(rows[1]!.text()).toContain('To-do')
  })

  it('shows only the new row when the row changes while a slow fetch is pending', async () => {
    setActivePinia(createPinia())
    useAccountStore().account = { subject: 'u1' } as never
    useDeviceStore().id = 'me'
    const sync = useSyncStore()
    sync.status = { state: 'online' } as SyncStatusView
    let releaseOld: (r: ChangeRecord[]) => void = () => {}
    sync.history = vi.fn((_t: string, id: string) =>
      id === 't1'
        ? new Promise<ChangeRecord[]>((res) => (releaseOld = res))
        : Promise.resolve([
            record({ changed: { title: 'Second task' }, previous: { title: 'b' } }),
          ]),
    )
    const wrapper = mount(ChangeHistory, { props: { table: 'tasks', rowId: 't1' } })
    await open(wrapper)
    await wrapper.setProps({ rowId: 't2' })
    await flushPromises()
    releaseOld([record({ changed: { title: 'First task' }, previous: { title: 'a' } })])
    await flushPromises()
    expect(wrapper.text()).toContain('Second task')
    expect(wrapper.text()).not.toContain('First task')
  })

  it('refetches on a sync revision bump while open, and does not fetch while collapsed', async () => {
    const { wrapper, history } = setup([])
    useSyncStore().revision++
    await flushPromises()
    expect(history).not.toHaveBeenCalled()
    await open(wrapper)
    expect(history).toHaveBeenCalledTimes(1)
    useSyncStore().revision++
    await flushPromises()
    expect(history).toHaveBeenCalledTimes(2)
  })

  it('joins the value changes of the task’s fields, each under its field’s name', async () => {
    setActivePinia(createPinia())
    useSettingsStore().dateFormat = 'iso'
    useAccountStore().account = { subject: 'u1' } as never
    useDeviceStore().id = 'me'
    const sync = useSyncStore()
    sync.status = { state: 'online' } as SyncStatusView
    sync.history = vi.fn(async (table: string) =>
      table === 'task_field_values'
        ? [record({ seq: 5, changed: { value: '"o1"' }, previous: { value: '"o2"' } })]
        : [record({ seq: 3, changed: { title: 'Renamed' }, previous: { title: 'Old' } })],
    )
    const show = (v: string | null) => (v === 'o1' ? 'High' : v === 'o2' ? 'Low' : '—')
    const wrapper = mount(ChangeHistory, {
      props: {
        table: 'tasks',
        rowId: 't1',
        fieldValues: [{ rowId: 't1:f1', name: 'done', show }],
      },
    })
    await open(wrapper)

    expect(sync.history).toHaveBeenCalledWith('task_field_values', 't1:f1')
    const rows = wrapper.findAll('[data-test="change-row"]')
    expect(rows).toHaveLength(2)
    // a field may be called anything, even a column's name: it is shown as named
    expect(rows[0].find('[data-test="change-line"]').text()).toMatch(/^done\s*Low\s*→\s*High$/)
    expect(rows[1].text()).toContain('Renamed')
  })
})
