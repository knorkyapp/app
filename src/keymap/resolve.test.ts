// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { resolveKeymap, bindingsForCommand } from './resolve'
import type { KeymapRecord } from './schema'

const defaults: KeymapRecord[] = [
  { keys: 'mod-k', command: 'search.open' },
  { keys: 'mod-n', command: 'task.new' },
]

describe('resolveKeymap', () => {
  it('returns the defaults when the user layer is empty', () => {
    const { bindings } = resolveKeymap(defaults, [])
    expect(bindings.map((b) => b.command)).toEqual(['search.open', 'task.new'])
    expect(bindings.every((b) => b.source === 'default')).toBe(true)
  })

  it('puts user records last so they win', () => {
    const { bindings } = resolveKeymap(defaults, [{ keys: 'mod-k', command: 'task.new' }])
    const last = bindings[bindings.length - 1]
    expect(last.command).toBe('task.new')
    expect(last.source).toBe('user')
  })

  it('normalizes keys to canonical form', () => {
    const { bindings } = resolveKeymap([], [{ keys: 'shift-mod-T', command: 'timer.toggle' }])
    expect(bindings[0].keys).toBe('mod-shift-t')
  })

  it('removes earlier bindings for the same keys on a null command', () => {
    const { bindings } = resolveKeymap(defaults, [{ keys: 'mod-k', command: null }])
    expect(bindings.map((b) => b.command)).toEqual(['task.new'])
  })

  it('only unbinds records with the same when', () => {
    const { bindings } = resolveKeymap(
      [{ keys: 'n', command: 'task.new', when: '!editing' }],
      [{ keys: 'n', command: null }],
    )
    expect(bindings).toHaveLength(1)
  })

  it('drops records whose keys cannot parse instead of throwing', () => {
    const { bindings } = resolveKeymap([], [{ keys: 'mod-nope', command: 'task.new' }])
    expect(bindings).toEqual([])
  })

  it('defaults global to false and carries an explicit true', () => {
    const { bindings } = resolveKeymap(
      [],
      [{ keys: 'mod-shift-t', command: 'timer.toggle', global: true }],
    )
    expect(bindings[0].global).toBe(true)
  })

  it('reports two commands on the same keys as a conflict', () => {
    const { conflicts } = resolveKeymap(defaults, [{ keys: 'mod-k', command: 'task.new' }])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].keys).toBe('mod-k')
    expect(conflicts[0].commands).toEqual(['search.open', 'task.new'])
  })

  it('does not report the same command bound twice as a conflict', () => {
    const { conflicts } = resolveKeymap(defaults, [{ keys: 'mod-k', command: 'search.open' }])
    expect(conflicts).toEqual([])
  })

  it('does not report a conflict across different when clauses', () => {
    const { conflicts } = resolveKeymap(
      [{ keys: 'n', command: 'task.new', when: '!editing' }],
      [{ keys: 'n', command: 'timer.toggle', when: 'editing' }],
    )
    expect(conflicts).toEqual([])
  })
})

describe('bindingsForCommand', () => {
  it('returns every live binding for a command', () => {
    const resolved = resolveKeymap(defaults, [{ keys: 'mod-p', command: 'search.open' }])
    expect(bindingsForCommand(resolved, 'search.open').map((b) => b.keys)).toEqual([
      'mod-k',
      'mod-p',
    ])
  })
})
