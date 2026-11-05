/**
 * The complete backup: every row of every user table, exactly as stored, in
 * one gzip-compressed JSON file (`.json.gz`).
 *
 * Gzip because the browser (`CompressionStream`) and every operating system
 * read and write it without extra code, and it shrinks a year of tracked time
 * about five-fold. Inside is plain JSON, so an unzipped backup can still be
 * read by a person or another program. Each table is stored as its column
 * names once plus rows of values, which keeps the names from repeating on
 * every row.
 *
 * A file is checked completely before anything is restored from it: its
 * format, its version, every table and every value. `prepareForRestore` then
 * stops what was running when the backup was taken.
 */

import { z } from 'zod'
import {
  DUMP_TABLES,
  type DumpTable,
  type DumpValue,
  type TableData,
  type TableDump,
} from '@/storage/sql/tableDump'
import { isHttpsUrl } from '@/utils/httpsUrl'

/** What the `format` field holds. Stored names need no brand. */
export const BACKUP_FORMAT = 'complete-backup'
/** The version this build writes and the newest it reads. */
export const BACKUP_VERSION = 1
/** A decompressed backup larger than this is refused rather than read. */
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024

export interface CompleteBackup {
  format: typeof BACKUP_FORMAT
  version: number
  /** When the backup was taken, ISO-8601 UTC. */
  createdAt: string
  tables: TableDump
}

/** Why a file cannot be restored; the settings page words each one. */
export type BackupFileProblem =
  'not-a-backup' | 'super-productivity' | 'newer-version' | 'damaged' | 'too-large'

export class BackupFileError extends Error {
  constructor(
    readonly problem: BackupFileProblem,
    detail: string,
  ) {
    super(`${problem}: ${detail}`)
    this.name = 'BackupFileError'
  }
}

export function buildCompleteBackup(tables: TableDump, now: Date): CompleteBackup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now.toISOString(), tables }
}

/** The backup as the bytes of a `.json.gz` file. */
export async function encodeCompleteBackup(backup: CompleteBackup): Promise<Uint8Array> {
  const json = streamOf(new TextEncoder().encode(JSON.stringify(backup)))
  return readAll(json.pipeThrough(new CompressionStream('gzip')), Infinity)
}

/** A stream of `bytes`, without `Blob.stream()` (which jsdom lacks). */
function streamOf(bytes: Uint8Array): ReadableStream<BufferSource> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes))
      controller.close()
    },
  })
}

const GZIP_MAGIC = [0x1f, 0x8b]

const isGzip = (bytes: Uint8Array): boolean =>
  bytes.length >= 2 && bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1]

/** All of a stream's bytes, refusing to read past `cap`. */
async function readAll(stream: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > cap) {
      await reader.cancel()
      throw new BackupFileError('too-large', `larger than ${cap} bytes unpacked`)
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

/** The text inside a backup file, unzipped when it is gzip. */
async function textOf(bytes: Uint8Array): Promise<string> {
  if (!isGzip(bytes)) {
    if (bytes.byteLength > MAX_BACKUP_BYTES) {
      throw new BackupFileError('too-large', `larger than ${MAX_BACKUP_BYTES} bytes`)
    }
    return new TextDecoder().decode(bytes)
  }
  try {
    const unzipped = streamOf(bytes).pipeThrough(new DecompressionStream('gzip'))
    return new TextDecoder().decode(await readAll(unzipped, MAX_BACKUP_BYTES))
  } catch (err) {
    if (err instanceof BackupFileError) throw err
    throw new BackupFileError('damaged', `the file could not be unpacked (${String(err)})`)
  }
}

const valueSchema = z.union([z.string(), z.number().refine(Number.isFinite), z.null()])

const tableSchema = z
  .object({
    columns: z.array(z.string().min(1)).min(1),
    rows: z.array(z.array(valueSchema)),
  })
  .refine((t) => new Set(t.columns).size === t.columns.length, 'a column is listed twice')
  .refine((t) => t.columns.includes('id'), 'a table has no id column')
  .refine(
    (t) => t.rows.every((r) => r.length === t.columns.length),
    'a row does not match its columns',
  )

const headerSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
})

// A table the backup lacks was added after it was taken, so it was empty then:
// it is restored empty. Like a missing column, this keeps every older backup
// restorable after a migration adds a table.
const optionalTable = tableSchema.optional().transform((t): TableData => t ?? emptyTable())

const tablesSchema = z.object(
  Object.fromEntries(DUMP_TABLES.map((t) => [t, optionalTable])) as Record<
    DumpTable,
    typeof optionalTable
  >,
)

function emptyTable(): TableData {
  return { columns: ['id'], rows: [] }
}

/** Reads and checks a backup file. Throws `BackupFileError` saying why it cannot be used. */
export async function decodeCompleteBackup(bytes: Uint8Array): Promise<CompleteBackup> {
  const text = await textOf(bytes)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new BackupFileError(isGzip(bytes) ? 'damaged' : 'not-a-backup', 'not JSON')
  }
  return checkDocument(parsed)
}

function checkDocument(parsed: unknown): CompleteBackup {
  if (isSuperProductivityBackup(parsed)) {
    throw new BackupFileError('super-productivity', 'a Super Productivity backup')
  }
  const header = headerSchema.safeParse(parsed)
  if (!header.success) throw new BackupFileError('not-a-backup', 'no complete-backup header')
  if (header.data.version > BACKUP_VERSION) {
    throw new BackupFileError('newer-version', `version ${header.data.version}`)
  }
  const raw = (parsed as { tables?: unknown }).tables
  if (raw && typeof raw === 'object') {
    const unknown = Object.keys(raw).filter((t) => !(DUMP_TABLES as readonly string[]).includes(t))
    if (unknown.length > 0) {
      throw new BackupFileError(
        'newer-version',
        `tables this version does not know: ${unknown.join(', ')}`,
      )
    }
  }
  const tables = tablesSchema.safeParse(raw)
  if (!tables.success) {
    throw new BackupFileError('damaged', z.prettifyError(tables.error))
  }
  return { ...header.data, format: BACKUP_FORMAT, tables: tables.data as TableDump }
}

/** The shape this app's other backup format (and Super Productivity itself) writes. */
function isSuperProductivityBackup(v: unknown): boolean {
  return (
    typeof v === 'object' &&
    v !== null &&
    'crossModelVersion' in v &&
    'data' in v &&
    !('format' in v)
  )
}

/** Where `name` sits in each of `table`'s rows; -1 when the backup lacks it. */
function column(table: TableData, name: string): number {
  return table.columns.indexOf(name)
}

/**
 * The backup's tables ready to restore. A timer or break that was running when
 * the backup was taken comes back stopped, so it does not count the time since:
 * a timer at its last saved beat (or start plus its banked time), a break at
 * the moment of the backup. An issue link whose address is not `https://`
 * (the app never stores one) loses its address and identifier: it then waits
 * for its tracker to fill both in again, as a link imported without them
 * does (`fillPendingLinks`). Nothing else changes.
 */
export function prepareForRestore(backup: CompleteBackup): TableDump {
  return {
    ...backup.tables,
    time_entries: stopRunningEntries(backup.tables.time_entries),
    breaks: stopRunningBreaks(backup.tables.breaks, backup.createdAt),
    task_links: dropUnsafeLinkUrls(backup.tables.task_links),
  }
}

function dropUnsafeLinkUrls(table: TableData): TableData {
  const url = column(table, 'url')
  if (url < 0) return table
  const identifier = column(table, 'identifier')
  const rows = table.rows.map((row) => {
    if (row[url] === null || isHttpsUrl(String(row[url]))) return row
    const next: DumpValue[] = [...row]
    next[url] = null
    if (identifier >= 0) next[identifier] = null
    return next
  })
  return { ...table, rows }
}

function stopRunningEntries(table: TableData): TableData {
  const end = column(table, 'end_time')
  const start = column(table, 'start_time')
  if (end < 0 || start < 0) return table
  const duration = column(table, 'duration_ms')
  const beat = column(table, 'heartbeat_at')
  const owner = column(table, 'owner_device_id')
  const rows = table.rows.map((row) => {
    if (row[end] !== null) return row
    const startMs = Date.parse(String(row[start]))
    const banked = duration >= 0 && typeof row[duration] === 'number' ? row[duration] : 0
    const beatMs = beat >= 0 && typeof row[beat] === 'string' ? Date.parse(row[beat]) : NaN
    const endMs = Math.max(startMs, Number.isFinite(beatMs) ? beatMs : startMs + banked)
    const next: DumpValue[] = [...row]
    next[end] = Number.isFinite(endMs) ? new Date(endMs).toISOString() : row[start]
    if (beat >= 0) next[beat] = null
    if (owner >= 0) next[owner] = null
    return next
  })
  return { ...table, rows }
}

function stopRunningBreaks(table: TableData, takenAt: string): TableData {
  const end = column(table, 'end_time')
  const start = column(table, 'start_time')
  if (end < 0 || start < 0) return table
  const takenMs = Date.parse(takenAt)
  const rows = table.rows.map((row) => {
    if (row[end] !== null) return row
    // A break's end must come after its start, even when the clock that
    // started it ran ahead of the one that took the backup.
    const endMs = Math.max(takenMs, Date.parse(String(row[start])) + 1)
    const next: DumpValue[] = [...row]
    next[end] = Number.isFinite(endMs) ? new Date(endMs).toISOString() : takenAt
    return next
  })
  return { ...table, rows }
}

/** What the restore question shows: when the backup was taken and what it holds. */
export interface BackupSummary {
  createdAt: string
  workspaces: number
  clients: number
  projects: number
  tasks: number
  entries: number
}

export function summarize(backup: CompleteBackup): BackupSummary {
  const live = (t: TableData): number => {
    const deleted = column(t, 'deleted_at')
    return deleted < 0 ? t.rows.length : t.rows.filter((r) => r[deleted] === null).length
  }
  const { tables } = backup
  return {
    createdAt: backup.createdAt,
    workspaces: live(tables.workspaces),
    clients: live(tables.clients),
    projects: live(tables.projects),
    tasks: live(tables.tasks),
    entries: live(tables.time_entries),
  }
}
