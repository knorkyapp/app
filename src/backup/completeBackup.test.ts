// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { DUMP_TABLES, type TableData, type TableDump } from '@/storage/sql/tableDump'
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupFileError,
  buildCompleteBackup,
  decodeCompleteBackup,
  encodeCompleteBackup,
  prepareForRestore,
  summarize,
  type BackupFileProblem,
  type CompleteBackup,
} from './completeBackup'

const NOW = new Date('2026-03-01T12:00:00.000Z')

function emptyDump(): TableDump {
  const empty = (): TableData => ({ columns: ['id'], rows: [] })
  return Object.fromEntries(DUMP_TABLES.map((t) => [t, empty()])) as unknown as TableDump
}

const ENTRY_COLUMNS = [
  'id',
  'task_id',
  'start_time',
  'end_time',
  'duration_ms',
  'owner_device_id',
  'heartbeat_at',
  'deleted_at',
]

function sampleDump(): TableDump {
  return {
    ...emptyDump(),
    workspaces: { columns: ['id', 'name', 'deleted_at'], rows: [['w1', 'Würfel & Co', null]] },
    tasks: {
      columns: ['id', 'title', 'deleted_at'],
      rows: [
        ['t1', 'Ünïcödé "quotes"', null],
        ['t2', 'gone', '2026-01-01T00:00:00.000Z'],
      ],
    },
    time_entries: {
      columns: ENTRY_COLUMNS,
      rows: [
        [
          'e1',
          't1',
          '2026-02-01T09:00:00.000Z',
          '2026-02-01T10:00:00.000Z',
          3_600_000,
          null,
          null,
          null,
        ],
      ],
    },
  }
}

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

async function problemOf(bytes: Uint8Array): Promise<BackupFileProblem> {
  try {
    await decodeCompleteBackup(bytes)
  } catch (err) {
    if (err instanceof BackupFileError) return err.problem
    throw err
  }
  throw new Error('the file was accepted')
}

describe('the backup file', () => {
  it('round-trips through gzip unchanged', async () => {
    const backup = buildCompleteBackup(sampleDump(), NOW)
    const bytes = await encodeCompleteBackup(backup)

    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]) // gzip
    expect(await decodeCompleteBackup(bytes)).toEqual(backup)
  })

  it('is much smaller than its JSON', async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => [
      `entry-${i}`,
      't1',
      '2026-02-01T09:00:00.000Z',
      '2026-02-01T10:00:00.000Z',
      3_600_000,
      null,
      null,
      null,
    ])
    const backup = buildCompleteBackup(
      { ...emptyDump(), time_entries: { columns: ENTRY_COLUMNS, rows } },
      NOW,
    )
    const bytes = await encodeCompleteBackup(backup)
    expect(bytes.byteLength).toBeLessThan(JSON.stringify(backup).length / 5)
  })

  it('also reads an unpacked backup', async () => {
    const backup = buildCompleteBackup(sampleDump(), NOW)
    expect(await decodeCompleteBackup(bytesOf(JSON.stringify(backup)))).toEqual(backup)
  })

  it('carries its format, version and time', () => {
    const backup = buildCompleteBackup(emptyDump(), NOW)
    expect(backup).toMatchObject({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: '2026-03-01T12:00:00.000Z',
    })
  })
})

describe('a backup from an older version', () => {
  it('restores a table it does not have as empty', async () => {
    const doc = buildCompleteBackup(sampleDump(), NOW)
    const tables = Object.fromEntries(
      Object.entries(doc.tables).filter(([name]) => name !== 'breaks'),
    )
    const decoded = await decodeCompleteBackup(bytesOf(JSON.stringify({ ...doc, tables })))
    expect(decoded.tables.breaks).toEqual({ columns: ['id'], rows: [] })
    expect(decoded.tables.tasks).toEqual(doc.tables.tasks)
  })
})

describe('a file that cannot be restored', () => {
  const valid = (): CompleteBackup => buildCompleteBackup(sampleDump(), NOW)
  const encoded = (doc: unknown) => bytesOf(JSON.stringify(doc))

  it('is not JSON', async () => {
    expect(await problemOf(bytesOf('hello'))).toBe('not-a-backup')
  })

  it('is some other JSON', async () => {
    expect(await problemOf(encoded({ hello: 'world' }))).toBe('not-a-backup')
  })

  it('is a Super Productivity backup', async () => {
    expect(await problemOf(encoded({ crossModelVersion: 4, data: {} }))).toBe('super-productivity')
  })

  it('comes from a newer version', async () => {
    expect(await problemOf(encoded({ ...valid(), version: BACKUP_VERSION + 1 }))).toBe(
      'newer-version',
    )
  })

  it('holds a table this version does not know', async () => {
    const doc = valid()
    expect(
      await problemOf(
        encoded({ ...doc, tables: { ...doc.tables, invoices_v2: { columns: ['id'], rows: [] } } }),
      ),
    ).toBe('newer-version')
  })

  it('has a row that does not match its columns', async () => {
    const doc = valid()
    const tasks = { ...doc.tables.tasks, rows: [['t1', 'short']] }
    expect(await problemOf(encoded({ ...doc, tables: { ...doc.tables, tasks } }))).toBe('damaged')
  })

  it('has a value that is neither text, number nor empty', async () => {
    const doc = valid()
    const tasks = { ...doc.tables.tasks, rows: [['t1', { evil: true }, null]] }
    expect(await problemOf(encoded({ ...doc, tables: { ...doc.tables, tasks } }))).toBe('damaged')
  })

  it('has a table without an id column', async () => {
    const doc = valid()
    const tags = { columns: ['name'], rows: [] }
    expect(await problemOf(encoded({ ...doc, tables: { ...doc.tables, tags } }))).toBe('damaged')
  })

  it('is cut off', async () => {
    const bytes = await encodeCompleteBackup(valid())
    expect(await problemOf(bytes.slice(0, Math.floor(bytes.length / 2)))).toBe('damaged')
  })
})

describe('preparing a restore', () => {
  const backupWith = (entries: unknown[][], breaks: unknown[][] = []): CompleteBackup =>
    buildCompleteBackup(
      {
        ...emptyDump(),
        time_entries: { columns: ENTRY_COLUMNS, rows: entries as TableData['rows'] },
        breaks: {
          columns: ['id', 'start_time', 'end_time', 'deleted_at'],
          rows: breaks as TableData['rows'],
        },
      },
      NOW,
    )

  it('stops a timer that was running at its last saved beat', () => {
    const backup = backupWith([
      [
        'e1',
        't1',
        '2026-03-01T09:00:00.000Z',
        null,
        7_200_000,
        'dev-a',
        '2026-03-01T11:59:50.000Z',
        null,
      ],
    ])
    const [row] = prepareForRestore(backup).time_entries.rows
    expect(row).toEqual([
      'e1',
      't1',
      '2026-03-01T09:00:00.000Z',
      '2026-03-01T11:59:50.000Z',
      7_200_000,
      null,
      null,
      null,
    ])
  })

  it('stops a timer that never beat at its start plus its banked time', () => {
    const backup = backupWith([
      ['e1', 't1', '2026-03-01T09:00:00.000Z', null, 60_000, null, null, null],
    ])
    expect(prepareForRestore(backup).time_entries.rows[0][3]).toBe('2026-03-01T09:01:00.000Z')
  })

  it('leaves finished entries alone', () => {
    const finished = [
      'e1',
      't1',
      '2026-03-01T09:00:00.000Z',
      '2026-03-01T10:00:00.000Z',
      3_600_000,
      null,
      null,
      null,
    ]
    expect(prepareForRestore(backupWith([finished])).time_entries.rows[0]).toEqual(finished)
  })

  it('ends a running break when the backup was taken, never before it started', () => {
    const backup = backupWith(
      [],
      [
        ['b1', '2026-03-01T11:30:00.000Z', null, null],
        ['b2', '2026-03-01T12:10:00.000Z', null, null], // a clock that ran ahead
      ],
    )
    const [b1, b2] = prepareForRestore(backup).breaks.rows
    expect(b1[2]).toBe('2026-03-01T12:00:00.000Z')
    expect(b2[2]).toBe('2026-03-01T12:10:00.001Z')
  })

  it('takes the address and identifier off an issue link that is not https', () => {
    const columns = ['id', 'task_id', 'source', 'external_id', 'identifier', 'url', 'linked_at']
    const backup = buildCompleteBackup(
      {
        ...emptyDump(),
        task_links: {
          columns,
          rows: [
            ['l1', 't1', 'github', '1', 'acme/app#1', 'javascript:alert(1)', NOW.toISOString()],
            [
              'l2',
              't1',
              'github',
              '2',
              'acme/app#2',
              'https://github.com/acme/app/issues/2',
              NOW.toISOString(),
            ],
            ['l3', 't1', 'linear', '3', null, null, NOW.toISOString()],
          ],
        },
      },
      NOW,
    )
    expect(prepareForRestore(backup).task_links.rows).toEqual([
      ['l1', 't1', 'github', '1', null, null, NOW.toISOString()],
      [
        'l2',
        't1',
        'github',
        '2',
        'acme/app#2',
        'https://github.com/acme/app/issues/2',
        NOW.toISOString(),
      ],
      ['l3', 't1', 'linear', '3', null, null, NOW.toISOString()],
    ])
  })

  it('does not change the backup it was given', () => {
    const backup = backupWith([['e1', 't1', '2026-03-01T09:00:00.000Z', null, 0, null, null, null]])
    prepareForRestore(backup)
    expect(backup.tables.time_entries.rows[0][3]).toBeNull()
  })
})

describe('summarize', () => {
  it('counts what is not deleted', () => {
    expect(summarize(buildCompleteBackup(sampleDump(), NOW))).toEqual({
      createdAt: '2026-03-01T12:00:00.000Z',
      workspaces: 1,
      clients: 0,
      projects: 0,
      tasks: 1,
      entries: 1,
    })
  })
})
