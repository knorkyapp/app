// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest'
import { i18n } from '@/i18n'
import type { Rejection } from '@/stores/sync'
import { describeRejection, type DescribeDeps } from './describeRejection'

function deps(): DescribeDeps {
  return {
    t: (key, named) => i18n.global.t(key, named ?? {}),
    taskTitle: () => null,
    tagName: () => null,
    fieldLabel: () => null,
    time: (iso) => iso,
    date: (iso) => iso,
  }
}

function rejection(over: Partial<Rejection>): Rejection {
  return {
    id: 1,
    tableName: 'clients',
    rowId: 'c1',
    op: 'PUT',
    data: JSON.stringify({ name: 'Acme' }),
    localRow: null,
    code: 0,
    reason: '',
    rejectedAt: '2026-10-05T10:00:00.000Z',
    dismissedAt: null,
    ...over,
  }
}

describe('describeRejection', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  /** The app's own reasons are stored in English (desktop and web alike); shown translated. */
  it.each([
    ['not uploaded before signing out', 'vor dem Abmelden'],
    ["not uploaded before resyncing — the server's copy replaces this change", 'Server'],
    ['not uploaded — kept here', 'aufbewahrt'],
    ['discarded when rebuilding the database', 'neu aufgebaut'],
    ['schema-update', 'Update'],
  ])('translates the kept-here reason %j', (reason, german) => {
    i18n.global.locale.value = 'de'

    const text = describeRejection(rejection({ reason }), deps())

    expect(text).toContain(german)
    expect(text).not.toContain(reason)
  })

  it('names a refused dashboard widget by its title', () => {
    const r = rejection({
      tableName: 'dashboard_widgets',
      rowId: 'w1',
      data: JSON.stringify({ title: 'Hours per client' }),
    })

    const text = describeRejection(r, deps())

    expect(text).toContain('dashboard widget')
    expect(text).toContain('Hours per client')
    expect(text).not.toContain('dashboard_widgets')
  })

  it('names a refused note by its title, in English and German', () => {
    const r = rejection({
      tableName: 'notes',
      rowId: 'n1',
      data: JSON.stringify({ title: 'Call with Anna' }),
    })

    const text = describeRejection(r, deps())
    expect(text).toContain('note')
    expect(text).toContain('Call with Anna')
    expect(text).not.toContain('notes')

    i18n.global.locale.value = 'de'
    expect(describeRejection(r, deps())).toContain('Notiz')
  })

  /** A server's refusal explains itself in its own words; nothing to translate. */
  it("shows a server's own reason as it is", () => {
    const reason = 'project belongs to another workspace'

    const text = describeRejection(rejection({ code: 403, reason }), deps())

    expect(text).toContain(reason)
  })

  it('says a refusal for the plan (code 402) needs a paid plan, in English and German', () => {
    const refused = rejection({ code: 402, reason: 'needs a paid plan' })
    try {
      expect(describeRejection(refused, deps())).toContain('needs a paid plan')
      i18n.global.locale.value = 'de'
      expect(describeRejection(refused, deps())).toContain('braucht einen bezahlten Tarif')
    } finally {
      i18n.global.locale.value = 'en'
    }
  })

  describe('server refusals of task types (code 409)', () => {
    const refuse = (reason: string) =>
      rejection({ tableName: 'time_entries', rowId: 'e1', op: 'PUT', code: 409, reason })

    it('translates the to-do refusal', () => {
      const reason = 'the task is a to-do and holds no time'
      expect(describeRejection(refuse(reason), deps())).toContain(
        i18n.global.t('sync.rejections.reasons.taskHoldsNoTime'),
      )
      expect(describeRejection(refuse(reason), deps())).not.toContain(reason)
      i18n.global.locale.value = 'de'
      expect(describeRejection(refuse(reason), deps())).toContain('Aufgabe')
    })

    it('translates the type-change refusal', () => {
      const reason = "a task's type cannot change"
      const text = describeRejection(refuse(reason), deps())
      expect(text).toContain(i18n.global.t('sync.rejections.reasons.taskTypeFixed'))
      expect(text).not.toContain(reason)
    })

    it('shows an unknown server reason as sent', () => {
      const reason = 'something the server made up'
      expect(describeRejection(refuse(reason), deps())).toContain(reason)
    })

    it('does not translate the same text under another code', () => {
      const reason = 'the task is a to-do and holds no time'
      const text = describeRejection({ ...refuse(reason), code: 403 }, deps())
      expect(text).toContain(reason)
    })
  })

  it('names a refused working day by its date and what it was made, in English and German', () => {
    const off = rejection({
      tableName: 'working_days',
      rowId: 'w1',
      op: 'PUT',
      data: JSON.stringify({ day: '2026-10-05', working: 0 }),
      code: 400,
      reason: 'bad',
    })
    const on = rejection({
      tableName: 'working_days',
      rowId: 'w2',
      op: 'PUT',
      data: JSON.stringify({ day: '2026-10-10', working: 1 }),
      code: 400,
      reason: 'bad',
    })
    // the day reaches the formatter as local midnight, never as UTC
    expect(describeRejection(off, deps())).toContain('Making 2026-10-05T00:00 a day off')
    expect(describeRejection(on, deps())).toContain('Making 2026-10-10T00:00 a working day')
    i18n.global.locale.value = 'de'
    expect(describeRejection(off, deps())).toContain('Der 2026-10-05T00:00 als freier Tag')
  })

  it('names a refused break by its times, in English and German', () => {
    const finished = rejection({
      tableName: 'breaks',
      rowId: 'b1',
      data: JSON.stringify({ start_time: '12:00', end_time: '12:30' }),
      code: 409,
      reason: 'conflict',
    })
    const open = rejection({
      tableName: 'breaks',
      rowId: 'b2',
      data: JSON.stringify({ start_time: '12:00' }),
      code: 409,
      reason: 'conflict',
    })
    expect(describeRejection(finished, deps())).toContain('A break from 12:00 to 12:30')
    expect(describeRejection(open, deps())).toContain('A break started at 12:00')
    i18n.global.locale.value = 'de'
    expect(describeRejection(finished, deps())).toContain('Eine Pause von 12:00 bis 12:30')
    expect(describeRejection(open, deps())).toContain('Eine Pause, begonnen um 12:00')
  })

  describe('task fields', () => {
    it('names a task field by its label', () => {
      const r = rejection({ tableName: 'task_fields', data: JSON.stringify({ label: 'Ticket' }) })
      expect(describeRejection(r, deps())).toContain('The task field “Ticket”')
    })

    it('names a value by its field and its task', () => {
      const r = rejection({
        tableName: 'task_field_values',
        data: JSON.stringify({ task_id: 't1', field_id: 'f1', value: '"A"' }),
      })
      const d = { ...deps(), taskTitle: () => 'Build login', fieldLabel: () => 'Ticket' }
      expect(describeRejection(r, d)).toContain('The field “Ticket” on task “Build login”')
    })

    it('still says what it was when neither field nor task is here', () => {
      const r = rejection({
        tableName: 'task_field_values',
        data: JSON.stringify({ task_id: 't1', field_id: 'f1' }),
      })
      expect(describeRejection(r, deps())).toContain('A field value on a task not on this device')
    })
  })

  describe('agent work', () => {
    it('names a row by its agent and its day', () => {
      const r = rejection({
        tableName: 'agent_work',
        data: JSON.stringify({ agent: 'claude-code', day: '2026-10-30' }),
      })
      expect(describeRejection(r, deps())).toContain('Claude Code on 2026-10-30T00:00')
    })

    it('falls back to the table when agent or day is missing', () => {
      const r = rejection({ tableName: 'agent_work', rowId: 'aw:x', data: '{}' })
      expect(describeRejection(r, deps())).toContain('A row in agent_work (aw:x)')
    })
  })

  it('names a refused account setting in words, in English and German', () => {
    const breaks = rejection({
      tableName: 'account_settings',
      data: JSON.stringify({ name: 'breaks_enabled', value: 'true' }),
    })
    const other = rejection({ tableName: 'account_settings', data: JSON.stringify({ name: 'x' }) })
    expect(describeRejection(breaks, deps())).toContain('The "Breaks" setting')
    expect(describeRejection(other, deps())).toContain('A setting')
    i18n.global.locale.value = 'de'
    try {
      expect(describeRejection(breaks, deps())).toContain('Die Einstellung „Pausen“')
    } finally {
      i18n.global.locale.value = 'en'
    }
  })
})
