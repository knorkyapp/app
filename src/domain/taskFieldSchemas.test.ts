// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  newTaskFieldSchema,
  parseTaskFieldConfig,
  parseTaskFieldValue,
  taskFieldConfigSchema,
} from './schemas'

describe('task field schemas', () => {
  it('trims a field label and refuses a blank or overlong one', () => {
    const parsed = newTaskFieldSchema.parse({ workspaceId: 'w1', label: '  Ticket ', type: 'text' })
    expect(parsed.label).toBe('Ticket')
    expect(() =>
      newTaskFieldSchema.parse({ workspaceId: 'w1', label: '   ', type: 'text' }),
    ).toThrow()
    expect(() =>
      newTaskFieldSchema.parse({ workspaceId: 'w1', label: 'x'.repeat(61), type: 'text' }),
    ).toThrow()
  })

  it('refuses a type v1 does not have', () => {
    expect(() =>
      newTaskFieldSchema.parse({ workspaceId: 'w1', label: 'Hours', type: 'number' }),
    ).toThrow()
  })

  it('refuses duplicate option ids and an empty option label', () => {
    const twice = {
      options: [
        { id: 'a', label: 'A' },
        { id: 'a', label: 'B' },
      ],
    }
    expect(taskFieldConfigSchema.safeParse(twice).success).toBe(false)
    expect(taskFieldConfigSchema.safeParse({ options: [{ id: 'a', label: ' ' }] }).success).toBe(
      false,
    )
  })

  it('reads a stored config, and gives null for one it cannot read', () => {
    expect(parseTaskFieldConfig('{"options":[{"id":"a","label":"A"}]}')).toEqual({
      options: [{ id: 'a', label: 'A' }],
    })
    expect(parseTaskFieldConfig('{}')).toEqual({ options: [] })
    expect(parseTaskFieldConfig('not json')).toBeNull()
  })

  it('reads a stored value as text, and gives null for anything else', () => {
    expect(parseTaskFieldValue('"ABC-12"')).toBe('ABC-12')
    expect(parseTaskFieldValue('42')).toBeNull()
    expect(parseTaskFieldValue('{')).toBeNull()
  })
})
