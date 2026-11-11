import type { KeymapRecord } from './schema'
import { formatKeys, parseKeys, type Stroke } from './stroke'

/** A live binding: a parsed record that survived merging and unbinding. */
export interface ResolvedBinding {
  keys: string // canonical
  chord: Stroke[]
  command: string
  when?: string
  global: boolean
  source: 'default' | 'user'
}

export interface KeymapConflict {
  keys: string
  when?: string
  commands: string[]
}

export interface ResolvedKeymap {
  bindings: ResolvedBinding[]
  conflicts: KeymapConflict[]
}

const slot = (keys: string, when?: string) => `${keys}\u0000${when?.trim() ?? ''}`

/**
 * Merge the shipped defaults with the user layer. User records come last, so
 * "last match wins" at dispatch makes them override; a null command removes
 * every earlier binding on the same keys + when.
 */
export function resolveKeymap(defaults: KeymapRecord[], user: KeymapRecord[]): ResolvedKeymap {
  const layered: { record: KeymapRecord; source: 'default' | 'user' }[] = [
    ...defaults.map((record) => ({ record, source: 'default' as const })),
    ...user.map((record) => ({ record, source: 'user' as const })),
  ]

  const bindings = layered.reduce<ResolvedBinding[]>((acc, { record, source }) => {
    let chord: Stroke[]
    try {
      chord = parseKeys(record.keys)
    } catch {
      return acc // unparseable records were already reported by validateKeymap
    }
    const keys = formatKeys(chord)
    if (record.command === null) {
      return acc.filter((b) => slot(b.keys, b.when) !== slot(keys, record.when))
    }
    return [
      ...acc,
      {
        keys,
        chord,
        command: record.command,
        when: record.when,
        global: record.global === true,
        source,
      },
    ]
  }, [])

  const bySlot = new Map<string, ResolvedBinding[]>()
  for (const b of bindings) {
    const key = slot(b.keys, b.when)
    bySlot.set(key, [...(bySlot.get(key) ?? []), b])
  }
  const conflicts = [...bySlot.values()]
    .map((group) => ({
      keys: group[0].keys,
      when: group[0].when,
      commands: [...new Set(group.map((b) => b.command))],
    }))
    .filter((c) => c.commands.length > 1)

  return { bindings, conflicts }
}

export function bindingsForCommand(resolved: ResolvedKeymap, commandId: string): ResolvedBinding[] {
  return resolved.bindings.filter((b) => b.command === commandId)
}

/**
 * The keys a command answers to now: its last binding, since a user binding
 * comes after the default it overrides. Null for a command with none.
 */
export function liveKeysFor(
  bindings: readonly ResolvedBinding[],
  commandId: string,
): string | null {
  return bindings.filter((b) => b.command === commandId).at(-1)?.keys ?? null
}
