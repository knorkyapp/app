import { z } from 'zod'
import { parseKeys } from './stroke'

/** One binding as written in keymap.json. */
export interface KeymapRecord {
  keys: string
  command: string | null
  when?: string
  global?: boolean
}

/** A validation failure, tied to the record index in the file. */
export interface KeymapProblem {
  index: number
  message: string
}

/** A raw entry that failed validation, kept verbatim so it survives a save. */
export interface RejectedRecord {
  index: number
  raw: unknown
}

export interface KeymapValidation {
  records: KeymapRecord[]
  problems: KeymapProblem[]
  rejected: RejectedRecord[]
}

/** Command ids the registry knows about, for semantic validation. */
export interface KnownCommands {
  commands: Set<string>
  globalCapable: Set<string>
}

// strict: an unknown field is a reported problem, not a silent drop
const recordSchema = z
  .object({
    keys: z.string().min(1),
    command: z.string().min(1).nullable(),
    when: z.string().optional(),
    global: z.boolean().optional(),
  })
  .strict()

/**
 * Validate a parsed keymap. Invalid records are skipped and reported; the rest
 * still load, so one typo never costs the user every other binding.
 */
export function validateKeymap(input: unknown, known: KnownCommands): KeymapValidation {
  if (!Array.isArray(input)) {
    return {
      records: [],
      problems: [{ index: -1, message: 'keymap must be an array of records' }],
      rejected: [],
    }
  }
  const records: KeymapRecord[] = []
  const problems: KeymapProblem[] = []
  const rejected: RejectedRecord[] = []
  const reject = (index: number, raw: unknown, message: string) => {
    problems.push({ index, message })
    rejected.push({ index, raw })
  }

  input.forEach((raw, index) => {
    const parsed = recordSchema.safeParse(raw)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      reject(index, raw, `${issue.path.join('.') || 'record'}: ${issue.message}`)
      return
    }
    const record = parsed.data
    let strokeCount = 0
    try {
      strokeCount = parseKeys(record.keys).length
    } catch (e) {
      reject(index, raw, (e as Error).message)
      return
    }
    if (record.command !== null && !known.commands.has(record.command)) {
      reject(index, raw, `unknown command "${record.command}"`)
      return
    }
    if (record.global) {
      if (record.command === null || !known.globalCapable.has(record.command)) {
        reject(index, raw, `"${record.command}" is not global-capable`)
        return
      }
      if (strokeCount > 1) {
        reject(index, raw, 'a global binding cannot be a chord')
        return
      }
    }
    records.push(record)
  })

  return { records, problems, rejected }
}

/** Parse keymap.json text; malformed JSON is a problem, never a throw. */
export function parseKeymapJson(text: string, known: KnownCommands): KeymapValidation {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    return {
      records: [],
      problems: [{ index: -1, message: `invalid JSON: ${(e as Error).message}` }],
      rejected: [],
    }
  }
  return validateKeymap(data, known)
}

/**
 * Serialize the user layer back to keymap.json text. Rejected raw entries are
 * spliced back in at their original index (clamped to the current length) so a
 * record a user can't yet fix (e.g. a typo'd field) survives every subsequent
 * save instead of being silently dropped the next time this is called.
 */
export function serializeKeymap(records: KeymapRecord[], rejected: RejectedRecord[] = []): string {
  const merged: unknown[] = [...records]
  for (const r of [...rejected].sort((a, b) => a.index - b.index)) {
    merged.splice(Math.min(r.index, merged.length), 0, r.raw)
  }
  return `${JSON.stringify(merged, null, 2)}\n`
}
