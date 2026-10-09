import { describe, it, expect, afterEach } from 'vitest'
import { i18n } from '@/i18n'
import type { Rejection } from '@/stores/sync'
import { describeRejection, type DescribeDeps } from './describeRejection'

function deps(): DescribeDeps {
  return {
    t: (key, named) => i18n.global.t(key, named ?? {}),
    taskTitle: () => null,
    tagName: () => null,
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

  /** A server's refusal explains itself in its own words; nothing to translate. */
  it("shows a server's own reason as it is", () => {
    const reason = 'project belongs to another workspace'

    const text = describeRejection(rejection({ code: 403, reason }), deps())

    expect(text).toContain(reason)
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
})
