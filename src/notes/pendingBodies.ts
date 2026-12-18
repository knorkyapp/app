import { shallowReactive } from 'vue'
import type { Note } from '@/domain/notes'
import type { NoteKey } from './crypto/noteCipher'
import { clearPlainTextCache } from './preview'
import { useNotesStore } from '@/stores/notes'
import { createLogger } from '@/utils/log'

/**
 * The note bodies that are not stored yet, by note id, outside any component:
 * a failed save outlives the page it was typed on and is tried again here.
 *
 * Bodies only: the envelope of an encrypted note, the Markdown of a normal
 * one. Saves of one note run one after another, each on the revision its own
 * text was built on. So an edit that never saw another change still names the
 * older revision, and the server keeps both texts.
 */
export const NOTE_RETRY_MS = 5_000
/** Retries wait twice as long each time, up to this. */
export const NOTE_RETRY_MAX_MS = 5 * 60_000

/** A key handed over and not taken within this long is dropped. */
export const NOTE_KEY_HANDOVER_MS = 10_000

const log = createLogger('notes')

/** One state of a note's body, and the one its text was built on. */
export interface NoteVersion {
  readonly parent: NoteVersion | null
  /** The body, once encrypted. Gone when stored or replaced. */
  readonly sealed: Promise<string> | null
  readonly body: string | null
  /** The stored revision; null until this version is stored. */
  readonly rev: string | null
}

type Version = { -readonly [K in keyof NoteVersion]: NoteVersion[K] }

interface Line {
  /** Oldest first; the one being saved stays in until it is stored. */
  waiting: Version[]
  saving: boolean
  /** The last save failed; the bodies wait for the next try. */
  failed: boolean
  /** How long the next retry waits. */
  retryMs: number
  /** A text could not be encrypted, so there is no body to try again. */
  sealFailed: boolean
  timer: ReturnType<typeof setTimeout> | undefined
  run: Promise<void>
}

const lines = shallowReactive(new Map<string, Line>())
/** Each open session's hand-over of its changed text. */
const openNotes = new Set<() => void>()

/** What an error is, without its message: that could quote a statement's values. */
export function errorKind(e: unknown): string {
  return e instanceof Error ? e.name : typeof e
}

/** The version a stored row holds. */
export function storedVersion(note: Note): NoteVersion {
  return { parent: null, sealed: null, body: null, rev: note.bodyRev }
}

function isBuiltOn(version: NoteVersion, older: NoteVersion): boolean {
  for (let v = version.parent; v !== null; v = v.parent) if (v === older) return true
  return false
}

/**
 * Whether the row holds `version` or one it was built on, and so no change
 * from elsewhere. Compares the body too: the store shows a save before the
 * save has returned its revision.
 */
export function comesFrom(version: NoteVersion, note: Note): boolean {
  for (let v: NoteVersion | null = version; v !== null; v = v.parent) {
    if (v.rev === note.bodyRev || (v.body !== null && v.body === note.body)) return true
  }
  return false
}

function baseRev(version: NoteVersion): string {
  for (let v = version.parent; v !== null; v = v.parent) if (v.rev !== null) return v.rev
  throw new Error('a note version without a stored base')
}

/** The newest body not stored yet, with the version it belongs to. */
export async function newestWaiting(
  id: string,
): Promise<{ version: NoteVersion; body: string } | null> {
  for (const version of [...(lines.get(id)?.waiting ?? [])].reverse()) {
    try {
      if (version.sealed) return { version, body: await version.sealed }
    } catch {
      // never became a body: the one before it is the newest
    }
  }
  return null
}

/** The same for a normal note, whose body needs no encrypting. */
export function newestPlain(id: string): { version: NoteVersion; body: string } | null {
  const version = lines.get(id)?.waiting.at(-1)
  return version && version.body !== null ? { version, body: version.body } : null
}

export function isSaving(id: string): boolean {
  return lines.get(id)?.saving ?? false
}

export function hasFailed(id: string): boolean {
  const line = lines.get(id)
  return line !== undefined && (line.failed || line.sealFailed)
}

/** Resolves when no save of the note is running, stored or not. Never rejects. */
export async function settled(id: string): Promise<void> {
  for (let line = lines.get(id); line?.saving; line = lines.get(id)) await line.run
}

/** Takes a body to store, or the promise of one still being encrypted. */
export function keepBody(
  id: string,
  parent: NoteVersion,
  body: string | Promise<string>,
): NoteVersion {
  const version: Version = {
    parent,
    sealed: Promise.resolve(body),
    body: typeof body === 'string' ? body : null,
    rev: null,
  }
  const line = lines.get(id) ?? newLine(id)
  line.waiting = [...line.waiting, version]
  line.sealFailed = false
  if (!line.saving) start(id, line)
  return version
}

/** Lets `flushAllNotes` ask an open session for its changed text; returns the way out. */
export function registerOpenNote(handOver: () => void): () => void {
  openNotes.add(handOver)
  return () => openNotes.delete(handOver)
}

/** Every open session hands over its changed text at once (encrypted, without locking). */
export function handOverOpenNotes(): void {
  for (const handOver of openNotes) {
    try {
      handOver()
    } catch (e) {
      log.error('could not hand over a note', errorKind(e))
    }
  }
}

/** Whether a save of any note is running now. */
export function noteSaveRunning(): boolean {
  return [...lines.values()].some((line) => line.saving)
}

/**
 * Before quitting or signing out: every open session hands over its changed
 * text (encrypted, without locking), and every waiting body is tried once
 * more, at once. Resolves when those saves are over; never rejects.
 */
export async function flushAllNotes(): Promise<void> {
  handOverOpenNotes()
  for (const [id, line] of lines) {
    if (!line.saving && line.waiting.length > 0) start(id, line)
  }
  await Promise.all([...lines.keys()].map(settled))
}

/** How many notes have a body that is not stored yet. */
export function waitingNoteCount(): number {
  return [...lines.values()].filter((line) => line.waiting.length > 0).length
}

/** A new note's key, from the dialog that made it to the first session of that note. */
const handedKeys = new Map<string, { key: NoteKey; timer: ReturnType<typeof setTimeout> }>()

/**
 * Hands over the key of a note just made, so its page opens without asking for
 * the password again. Taken once by `takeNoteKey`; dropped after
 * `NOTE_KEY_HANDOVER_MS`. The password itself never comes here.
 */
export function handOverNoteKey(id: string, key: NoteKey): void {
  clearTimeout(handedKeys.get(id)?.timer)
  handedKeys.set(id, { key, timer: setTimeout(() => handedKeys.delete(id), NOTE_KEY_HANDOVER_MS) })
}

/** The key handed over for this note, once; null when there is none (any more). */
export function takeNoteKey(id: string): NoteKey | null {
  const handed = handedKeys.get(id)
  if (!handed) return null
  clearTimeout(handed.timer)
  handedKeys.delete(id)
  return handed.key
}

/** Forgets every waiting body and handed-over key: the data they belong to was wiped here. */
export function dropPendingBodies(): void {
  for (const line of lines.values()) clearTimeout(line.timer)
  lines.clear()
  for (const handed of handedKeys.values()) clearTimeout(handed.timer)
  handedKeys.clear()
  clearPlainTextCache()
}

function newLine(id: string): Line {
  const line: Line = shallowReactive({
    waiting: [],
    saving: false,
    failed: false,
    retryMs: NOTE_RETRY_MS,
    sealFailed: false,
    timer: undefined,
    run: Promise.resolve(),
  })
  lines.set(id, line)
  return line
}

function start(id: string, line: Line): void {
  clearTimeout(line.timer)
  line.saving = true
  line.run = saveAll(id, line).finally(() => {
    line.saving = false
    // one that came in after the last look
    if (lines.get(id) === line && line.waiting.length > 0 && !line.failed) start(id, line)
  })
}

async function saveAll(id: string, line: Line): Promise<void> {
  while (line.waiting.length > 0) {
    await seal(line)
    if (lines.get(id) !== line) return
    const next = line.waiting[0]
    if (next && next.body !== null && !(await save(id, line, next, next.body))) return
  }
  if (!line.sealFailed) lines.delete(id)
}

/** Waits for the bodies being encrypted, then lets a newer one replace those it was built on. */
async function seal(line: Line): Promise<void> {
  for (const version of line.waiting) {
    try {
      if (version.sealed) version.body = await version.sealed
    } catch (e) {
      log.error('could not encrypt a note', errorKind(e))
      line.sealFailed = true
      line.waiting = line.waiting.filter((v) => v !== version)
    }
  }
  const replaced = line.waiting.filter((v) =>
    line.waiting.some((newer) => newer.body !== null && isBuiltOn(newer, v)),
  )
  line.waiting = line.waiting.filter((v) => !replaced.includes(v))
  replaced.forEach(release)
}

/** Later versions keep their chain of parents; the bodies in it must not pile up. */
function release(version: Version): void {
  version.sealed = null
  version.body = null
}

/** Stores one version; false when this run is over. */
async function save(id: string, line: Line, version: Version, body: string): Promise<boolean> {
  const notes = useNotesStore()
  try {
    version.rev = (await notes.saveBody(id, body, baseRev(version))).bodyRev
    release(version)
    // Nothing later needs what came before a stored version.
    version.parent = null
    line.waiting = line.waiting.filter((v) => v !== version)
    line.failed = false
    line.retryMs = NOTE_RETRY_MS
    return lines.get(id) === line
  } catch (e) {
    await notes.load()
    if (lines.get(id) !== line) return false
    if (!notes.failed && !notes.items.some((n) => n.id === id)) {
      log.info('a note was deleted before its last text was stored')
      lines.delete(id)
      return false
    }
    // once per note until it is stored again, not at every retry
    if (!line.failed) log.warn('could not save a note, trying again', errorKind(e))
    line.failed = true
    line.timer = setTimeout(() => start(id, line), line.retryMs)
    line.retryMs = Math.min(line.retryMs * 2, NOTE_RETRY_MAX_MS)
    return false
  }
}
