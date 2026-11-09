import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSyncStore, type Rejection } from '@/stores/sync'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import { useSettingsStore } from '@/stores/settings'
import { useToastsStore } from '@/stores/toasts'
import type { Tag, Task } from '@/domain/types'
import { i18n } from '@/i18n'
import SyncRejections from './SyncRejections.vue'
import { FREE, PLUS, planWith } from './plan/planTesting'

// Built from local wall-clock times so the expected "10:00" holds in any
// time zone the suite runs in.
const START = new Date(2026, 8, 28, 10, 0).toISOString()
const END = new Date(2026, 8, 28, 11, 30).toISOString()

function rejection(over: Partial<Rejection>): Rejection {
  return {
    id: 1,
    tableName: 'time_entries',
    rowId: 'e1',
    op: 'PUT',
    data: null,
    localRow: null,
    code: 403,
    reason: 'the task belongs to another account',
    rejectedAt: '2026-09-28T12:00:00.000Z',
    dismissedAt: null,
    ...over,
  }
}

const ENTRY_ROW = JSON.stringify({
  id: 'e1',
  task_id: 't1',
  note: '',
  start_time: START,
  end_time: END,
})

function setup(rows: Rejection[]) {
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  settings.timeFormat = '24h'
  settings.dateFormat = 'iso'
  const tasks = useTasksStore()
  tasks.lookup = new Map([['t1', { id: 't1', title: 'Build login' } as Task]])
  const loadAll = vi.fn().mockResolvedValue(undefined)
  tasks.loadAll = loadAll
  const tags = useTagsStore()
  tags.lookup = new Map([['g1', { id: 'g1', name: 'urgent' } as Tag]])
  tags.loadAll = vi.fn().mockResolvedValue(undefined)
  const sync = useSyncStore()
  sync.rejections = rows
  const loadRejections = vi.fn().mockResolvedValue(undefined)
  const dismiss = vi.fn().mockResolvedValue(undefined)
  const restore = vi.fn().mockResolvedValue(undefined)
  sync.loadRejections = loadRejections
  sync.dismiss = dismiss
  sync.restore = restore
  const toasts = useToastsStore()
  const toast = vi.fn()
  toasts.show = toast
  const wrapper = mount(SyncRejections)
  return { wrapper, loadRejections, dismiss, restore, toast, loadAll }
}

function texts(wrapper: ReturnType<typeof setup>['wrapper']) {
  return wrapper.findAll('[data-test="rejection-text"]').map((w) => w.text())
}

describe('SyncRejections', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  it('loads the list when it opens', async () => {
    const { loadRejections } = setup([])
    await flushPromises()

    expect(loadRejections).toHaveBeenCalled()
  })

  it('shows nothing when the server refused nothing', () => {
    const { wrapper } = setup([])

    expect(wrapper.find('[data-test="sync-rejections-list"]').exists()).toBe(false)
  })

  it('describes a refused time entry in words, with its task and times', () => {
    const { wrapper } = setup([rejection({ data: ENTRY_ROW, localRow: ENTRY_ROW })])

    expect(texts(wrapper)).toEqual([
      'A time entry on “Build login” from 10:00 to 11:30 on 2026-09-28 was removed from this device because the server refused it: the task belongs to another account',
    ])
  })

  it('describes a time entry from the operation data when the row is gone', () => {
    const { wrapper } = setup([
      rejection({ op: 'PATCH', data: ENTRY_ROW, localRow: null, reason: 'overlaps' }),
    ])

    expect(texts(wrapper)).toEqual([
      'A time entry on “Build login” from 10:00 to 11:30 on 2026-09-28 was changed back on this device because the server refused the change: overlaps',
    ])
  })

  it('says so when the entry’s task is not on this device', () => {
    const row = JSON.stringify({ id: 'e1', task_id: 'gone', start_time: START, end_time: null })
    const { wrapper } = setup([rejection({ localRow: row })])

    expect(texts(wrapper)[0]).toBe(
      'A time entry on a task not on this device started at 10:00 on 2026-09-28 was removed from this device because the server refused it: the task belongs to another account',
    )
  })

  /** German, where a relative clause here would need a closing comma. */
  it('says it in German too', () => {
    const row = JSON.stringify({ id: 'e1', task_id: 'gone', start_time: START, end_time: END })
    i18n.global.locale.value = 'de'
    try {
      const { wrapper } = setup([
        rejection({ localRow: row, reason: 'gehört einem anderen Konto' }),
      ])

      expect(texts(wrapper)[0]).toBe(
        'Ein Zeiteintrag bei einer auf diesem Gerät unbekannten Aufgabe von 10:00 bis 11:30 am 2026-09-28 wurde von diesem Gerät entfernt, weil der Server die Änderung abgelehnt hat: gehört einem anderen Konto',
      )
    } finally {
      i18n.global.locale.value = 'en'
    }
  })

  it('describes a refused task by its title', () => {
    const { wrapper } = setup([
      rejection({
        tableName: 'tasks',
        rowId: 't9',
        op: 'PATCH',
        data: JSON.stringify({ title: 'Write report' }),
        localRow: JSON.stringify({ id: 't9', title: 'Write report', project_id: 'p1' }),
        reason: 'the project was deleted',
      }),
    ])

    expect(texts(wrapper)).toEqual([
      'The task “Write report” was changed back on this device because the server refused the change: the project was deleted',
    ])
  })

  describe('a task’s link and a task’s tag', () => {
    const LINK = JSON.stringify({
      id: 'l1',
      task_id: 't1',
      source: 'github',
      external_id: '99',
      identifier: 'app#12',
      url: 'https://github.com/x/app/issues/12',
    })
    const linkRow = (row: string) =>
      rejection({ tableName: 'task_links', rowId: 'l1', localRow: row, code: 409, reason: 'taken' })
    const tagRow = (taskId: string, tagId: string) =>
      rejection({
        tableName: 'task_tags',
        rowId: 'tt1',
        localRow: JSON.stringify({ id: 'tt1', task_id: taskId, tag_id: tagId }),
        code: 409,
        reason: 'its parent is missing',
      })

    it('names a link by its task and the issue it links to', () => {
      const { wrapper } = setup([linkRow(LINK)])

      expect(texts(wrapper)[0]).toBe(
        'The link from task “Build login” to GitHub issue app#12 was removed from this device because the server refused it: taken',
      )
    })

    it('names a link whose task is not on this device, and an unknown source as is', () => {
      const row = JSON.stringify({ ...JSON.parse(LINK), task_id: 'gone', source: 'jira' })
      const { wrapper } = setup([linkRow(row)])

      expect(texts(wrapper)[0]).toMatch(
        /^The link from a task not on this device to jira issue app#12 was removed/,
      )
    })

    it('falls back to the table and id for a link with no issue to name', () => {
      const { wrapper } = setup([linkRow(JSON.stringify({ id: 'l1', task_id: 't1' }))])

      expect(texts(wrapper)[0]).toMatch(/^A row in task_links \(l1\)/)
    })

    it('names a task’s tag by both, or by what of them is known', () => {
      // four rows: the list folds the changes of one row into one line
      const { wrapper } = setup([
        tagRow('t1', 'g1'),
        { ...tagRow('gone', 'g1'), id: 2, rowId: 'tt2' },
        { ...tagRow('t1', 'gone'), id: 3, rowId: 'tt3' },
        { ...tagRow('gone', 'gone'), id: 4, rowId: 'tt4' },
      ])

      expect(texts(wrapper).map((t) => t.split(' was removed')[0])).toEqual([
        'The tag “urgent” on task “Build login”',
        'The tag “urgent” on a task not on this device',
        'A tag on task “Build login”',
        'A tag on a task not on this device',
      ])
    })

    it('says both in German too', () => {
      i18n.global.locale.value = 'de'
      try {
        const { wrapper } = setup([linkRow(LINK), { ...tagRow('t1', 'g1'), id: 2 }])

        expect(texts(wrapper).map((t) => t.split(' wurde ')[0])).toEqual([
          'Die Verknüpfung der Aufgabe „Build login“ mit GitHub-Issue app#12',
          'Das Tag „urgent“ an der Aufgabe „Build login“',
        ])
      } finally {
        i18n.global.locale.value = 'en'
      }
    })
  })

  it('falls back to the table and id for a row it cannot describe', () => {
    const { wrapper } = setup([
      rejection({
        tableName: 'invoice_exports',
        rowId: 'x9',
        op: 'DELETE',
        reason: 'invoices cannot be deleted',
      }),
    ])

    expect(texts(wrapper)).toEqual([
      'A row in invoice_exports (x9) was restored on this device because the server refused to delete it: invoices cannot be deleted',
    ])
  })

  it('falls back too when a known table’s row has nothing to name it by', () => {
    const { wrapper } = setup([
      rejection({ tableName: 'tasks', rowId: 't9', op: 'DELETE', data: 'not json' }),
    ])

    expect(texts(wrapper)[0]).toContain('A row in tasks (t9)')
  })

  /** Sign-out's forced path keeps changes here; the server never saw them. */
  it('says a change kept at sign-out was not uploaded, rather than refused', () => {
    const { wrapper } = setup([
      rejection({ code: 0, localRow: ENTRY_ROW, reason: 'not uploaded before signing out' }),
    ])

    expect(texts(wrapper)[0]).toBe(
      'A time entry on “Build login” from 10:00 to 11:30 on 2026-09-28 was kept here instead of being uploaded: not uploaded before signing out',
    )
  })

  it('dismisses a row', async () => {
    const { wrapper, dismiss } = setup([rejection({ id: 7, localRow: ENTRY_ROW })])

    await wrapper.get('[data-test="rejection-dismiss"]').trigger('click')

    expect(dismiss).toHaveBeenCalledWith(7)
  })

  /** A rebuild keeps every queued change of a row; the newest stands for all. */
  it('folds the changes of one row into one line, saying how many more there are', async () => {
    const { wrapper, dismiss } = setup([
      rejection({ id: 9, code: 0, reason: 'schema-update', localRow: ENTRY_ROW }),
      rejection({ id: 8, code: 0, reason: 'schema-update', localRow: ENTRY_ROW }),
      rejection({ id: 7, code: 0, reason: 'schema-update', localRow: ENTRY_ROW }),
      rejection({ id: 6, rowId: 'e2', localRow: ENTRY_ROW }),
    ])

    expect(texts(wrapper)).toHaveLength(2)
    expect(wrapper.findAll('[data-test="rejection-more"]').map((w) => w.text())).toEqual([
      '2 more changes to the same row are kept with it.',
    ])
    await wrapper.get('[data-test="rejection-dismiss"]').trigger('click')
    await flushPromises()
    expect(dismiss.mock.calls.map(([id]) => id)).toEqual([9, 8, 7])
  })

  it('restores a row from its newest snapshot, and says so', async () => {
    const { wrapper, restore, toast } = setup([
      rejection({ id: 9, code: 0, reason: 'schema-update', localRow: ENTRY_ROW }),
      rejection({ id: 8, code: 0, reason: 'schema-update', localRow: ENTRY_ROW }),
    ])

    await wrapper.get('[data-test="rejection-restore"]').trigger('click')
    await flushPromises()

    expect(restore).toHaveBeenCalledWith(9)
    expect(toast).toHaveBeenCalledWith({
      message: 'Restored on this device. It uploads with the next sync.',
    })
  })

  it('offers no restore without a snapshot of the row', () => {
    const { wrapper } = setup([rejection({ op: 'DELETE', localRow: null })])
    expect(wrapper.find('[data-test="rejection-restore"]').exists()).toBe(false)
  })

  it('says which parent to restore first, in the reader’s words', async () => {
    const { wrapper, restore, toast } = setup([rejection({ localRow: ENTRY_ROW })])
    restore.mockRejectedValueOnce(new Error('PARENT_MISSING:tasks'))

    await wrapper.get('[data-test="rejection-restore"]').trigger('click')
    await flushPromises()

    expect(toast).toHaveBeenCalledWith({
      message: 'Restore its task first: it is not on this device.',
    })
  })

  it('tells any other refusal as it is', async () => {
    const { wrapper, restore, toast } = setup([rejection({ localRow: ENTRY_ROW })])
    restore.mockRejectedValueOnce(new Error('disk is full'))

    await wrapper.get('[data-test="rejection-restore"]').trigger('click')
    await flushPromises()

    expect(toast).toHaveBeenCalledWith({ message: 'Could not restore it: disk is full' })
  })

  /** Nothing is lost: every field, the data and the local row, as JSON. */
  it('copies the full details as JSON', async () => {
    const { wrapper } = setup([rejection({ data: ENTRY_ROW, localRow: ENTRY_ROW })])

    const copy = wrapper.get('[data-test="copy-btn"]')
    expect(copy.attributes('aria-label')).toBe('Copy details')
    await copy.trigger('click')
    await flushPromises()

    const written = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0]
    const details = JSON.parse(written)
    expect(details).toMatchObject({
      table: 'time_entries',
      rowId: 'e1',
      op: 'PUT',
      code: 403,
      reason: 'the task belongs to another account',
      rejectedAt: '2026-09-28T12:00:00.000Z',
      data: { task_id: 't1', start_time: START },
      localRow: { task_id: 't1', end_time: END },
    })
  })

  it('keeps unreadable JSON as text in the copied details', async () => {
    const { wrapper } = setup([rejection({ data: 'not json' })])

    await wrapper.get('[data-test="copy-btn"]').trigger('click')
    await flushPromises()

    const written = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(JSON.parse(written).data).toBe('not json')
  })

  it('offers the upgrade for a plan refusal while the plan is limited', async () => {
    const { wrapper } = setup([rejection({ code: 402, localRow: ENTRY_ROW })])
    planWith(FREE)
    await flushPromises()
    expect(wrapper.find('[data-test="rejection-upgrade"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="rejection-restore"]').exists()).toBe(false)
  })

  it('offers Restore for a plan refusal once the plan has room', async () => {
    const { wrapper } = setup([rejection({ code: 402, localRow: ENTRY_ROW })])
    planWith(PLUS)
    await flushPromises()
    expect(wrapper.find('[data-test="rejection-upgrade"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="rejection-restore"]').exists()).toBe(true)
  })
})
