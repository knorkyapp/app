// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { validateKeymap, parseKeymapJson, serializeKeymap, type KnownCommands } from './schema'

const known: KnownCommands = {
  commands: new Set(['search.open', 'timer.toggle', 'nav.settings']),
  globalCapable: new Set(['timer.toggle']),
}

describe('validateKeymap', () => {
  it('accepts a valid record set', () => {
    const { records, problems } = validateKeymap(
      [
        { keys: 'mod-k', command: 'search.open' },
        { keys: 'mod-shift-t', command: 'timer.toggle', global: true },
        { keys: 'mod-1', command: null },
      ],
      known,
    )
    expect(problems).toEqual([])
    expect(records).toHaveLength(3)
  })

  it('reports a non-array input and yields no records', () => {
    const { records, problems } = validateKeymap({ 'mod-k': 'search.open' }, known)
    expect(records).toEqual([])
    expect(problems[0].message).toMatch(/array/i)
  })

  it('rejects unknown fields rather than dropping them', () => {
    const { records, problems } = validateKeymap([{ key: 'mod-k', command: 'search.open' }], known)
    expect(records).toEqual([])
    expect(problems[0].index).toBe(0)
  })

  it('reports an unknown command id', () => {
    const { problems } = validateKeymap([{ keys: 'mod-k', command: 'nope.nope' }], known)
    expect(problems[0].message).toMatch(/unknown command/i)
  })

  it('reports an unparseable stroke', () => {
    const { problems } = validateKeymap([{ keys: 'mod-nope', command: 'search.open' }], known)
    expect(problems[0].message).toMatch(/unknown key/i)
  })

  it('reports global on a command that is not global-capable', () => {
    const { problems } = validateKeymap(
      [{ keys: 'mod-k', command: 'search.open', global: true }],
      known,
    )
    expect(problems[0].message).toMatch(/not global/i)
  })

  it('reports global on a chord', () => {
    const { problems } = validateKeymap(
      [{ keys: 'ctrl-k ctrl-s', command: 'timer.toggle', global: true }],
      known,
    )
    expect(problems[0].message).toMatch(/chord/i)
  })

  it('keeps the valid records when one is invalid', () => {
    const { records, problems } = validateKeymap(
      [
        { keys: 'mod-k', command: 'search.open' },
        { keys: 'mod-nope', command: 'search.open' },
        { keys: 'mod-1', command: 'nav.settings' },
      ],
      known,
    )
    expect(records.map((r) => r.keys)).toEqual(['mod-k', 'mod-1'])
    expect(problems).toHaveLength(1)
    expect(problems[0].index).toBe(1)
  })

  it('reports every rejected raw entry verbatim, tagged with its original index', () => {
    const badEntry = { key: 'mod-x', command: 'search.open' } // typo: "key" not "keys"
    const { rejected } = validateKeymap(
      [{ keys: 'mod-k', command: 'search.open' }, badEntry],
      known,
    )
    expect(rejected).toEqual([{ index: 1, raw: badEntry }])
  })
})

describe('parseKeymapJson', () => {
  it('reports malformed JSON without throwing', () => {
    const { records, problems } = parseKeymapJson('[{ oops', known)
    expect(records).toEqual([])
    expect(problems[0].message).toMatch(/json/i)
  })

  it('round-trips through serializeKeymap', () => {
    const records = [{ keys: 'mod-k', command: 'search.open' }]
    expect(parseKeymapJson(serializeKeymap(records), known).records).toEqual(records)
  })
})

describe('serializeKeymap with rejected entries', () => {
  it('splices a rejected raw entry back in at its original index', () => {
    const badEntry = { key: 'mod-x', command: 'search.open' }
    const text = serializeKeymap(
      [{ keys: 'mod-k', command: 'search.open' }],
      [{ index: 1, raw: badEntry }],
    )
    expect(JSON.parse(text)).toEqual([{ keys: 'mod-k', command: 'search.open' }, badEntry])
  })

  it('round-trips a file with one valid and one invalid record byte-for-byte in content', () => {
    const badEntry = { key: 'mod-x', command: 'search.open' }
    const original = JSON.stringify([{ keys: 'mod-k', command: 'search.open' }, badEntry])
    const { records, rejected } = parseKeymapJson(original, known)
    const text = serializeKeymap(records, rejected)
    expect(JSON.parse(text)).toEqual(JSON.parse(original))
  })
})
