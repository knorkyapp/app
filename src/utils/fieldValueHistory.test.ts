// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { ChangeRecord } from '@/sync/api'
import { fieldValueRecords } from './fieldValueHistory'

function record(over: Partial<ChangeRecord>): ChangeRecord {
  return {
    seq: 1,
    deviceId: 'me',
    operation: 'PATCH',
    status: 'applied',
    changed: {},
    previous: {},
    clientTime: null,
    appliedAt: '2026-10-28T10:00:00.000Z',
    ...over,
  }
}

const show = (v: string | null) => (v === null ? 'empty' : v === 'o1' ? 'High' : v)

describe('fieldValueRecords', () => {
  it('reads a change of value as one line under the field’s name', () => {
    const [r] = fieldValueRecords(
      [record({ changed: { value: '"B"', updated_at: 'x' }, previous: { value: '"A"' } })],
      'Ticket',
      show,
    )
    expect(r.line).toEqual({ field: 'Ticket', from: 'A', to: 'B' })
  })

  it('reads a first value with no before', () => {
    const [r] = fieldValueRecords(
      [record({ operation: 'PUT', changed: { value: '"A"', task_id: 't' }, previous: null })],
      'Ticket',
      show,
    )
    expect(r.line).toEqual({ field: 'Ticket', from: null, to: 'A' })
  })

  it('reads a cleared value — its row deleted — as emptied, not as a deletion', () => {
    const [r] = fieldValueRecords(
      [record({ operation: 'DELETE', changed: null, previous: { value: '"A"', task_id: 't' } })],
      'Ticket',
      show,
    )
    expect(r.line).toEqual({ field: 'Ticket', from: 'A', to: 'empty' })
    expect(r.operation).toBe('PATCH')
  })

  it('names a selection’s option, and leaves out what changed no value', () => {
    const out = fieldValueRecords(
      [
        record({ seq: 2, changed: { value: '"o1"' }, previous: { value: '"o2"' } }),
        record({ seq: 1, changed: { updated_at: 'x' }, previous: { updated_at: 'y' } }),
        record({ seq: 3, status: 'ignored', changed: { value: '"o1"' } }),
      ],
      'Priority',
      show,
    )
    expect(out.map((r) => r.line)).toEqual([{ field: 'Priority', from: 'o2', to: 'High' }])
  })
})
