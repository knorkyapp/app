// @vitest-environment node
// The complete backup's database side: dumping every table and replacing all
// data with a dump, all or nothing. Runs on the real schema, through the same
// statement checks the desktop's SQL bridge applies.
import { describe, it, expect } from 'vitest'
import { exec, frozen, makeTask, makeWorkspace, rows, scalar } from './testing/fixtures'
import type { TestSqlRepository } from './testing/testRepository'
import {
  BROKEN_REFERENCES,
  DUMP_TABLES,
  NEWER_BACKUP,
  SYNC_ACTIVE_RESTORE,
  type TableDump,
} from './tableDump'

const T = '2025-12-01T00:00:00.000Z'

/** One row in every user table, the rarer ones written directly. */
async function seedEveryTable(repo: TestSqlRepository): Promise<void> {
  const ws = await makeWorkspace(repo)
  const task = await makeTask(repo, ws)
  const projectId = task.projectId
  const clientId = scalar(repo, 'SELECT client_id FROM projects WHERE id = ?', projectId) as string
  const entry = await repo.createEntry({
    taskId: task.id,
    startTime: '2025-12-01T09:00:00.000Z',
    endTime: '2025-12-01T10:00:00.000Z',
    note: 'Wrote it',
  })
  await repo.deleteEntry(entry.id) // a soft-deleted row is data too
  await repo.createEntry({
    taskId: task.id,
    startTime: '2025-12-02T09:00:00.000Z',
    endTime: '2025-12-02T09:30:00.000Z',
    note: '',
  })
  await repo.addBreak('', '2025-12-02T12:00:00.000Z', '2025-12-02T12:30:00.000Z', 'Lunch')
  await repo.setWorkingDay('2025-12-06', true)
  exec(
    repo,
    `INSERT INTO client_goals VALUES ('g1', ?, 'Minimum', 600, ?, ?, NULL, NULL)`,
    clientId,
    T,
    T,
  )
  exec(repo, `INSERT INTO tags VALUES ('tag1', ?, 'urgent', '#f00', 0, ?, ?, NULL, NULL)`, ws, T, T)
  exec(repo, `INSERT INTO task_tags VALUES ('tt1', ?, 'tag1', NULL)`, task.id)
  exec(
    repo,
    `INSERT INTO task_fields VALUES ('f1', ?, 'Ticket', 'text', '{}', 0, ?, ?, NULL, NULL, NULL, NULL)`,
    ws,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO task_field_values VALUES ('vf1', ?, 'f1', '"A-1"', ?, ?, NULL, NULL)`,
    task.id,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO agent_work (id, agent, session_id, day, started_at, last_at, work_ms, created_at, updated_at) VALUES ('aw:codex:2025-12-02:-:s', 'codex', 's', '2025-12-02', ?, ?, 5000, ?, ?)`,
    T,
    T,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO account_settings (id, name, value, created_at, updated_at) VALUES ('s1', 'breaks_enabled', 'true', ?, ?)`,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO dashboard_widgets (id, title, spec, layout, catalog_version, created_at, updated_at) VALUES ('dw1', 'Hours', '{}', '{"x":0,"y":0,"w":4,"h":2}', 1, ?, ?)`,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO notes (id, workspace_id, client_id, project_id, type, title, body, body_rev, note_date, created_at, updated_at) VALUES ('n1', ?, ?, NULL, 'normal', 'Call', 'Agreed', 'r1', '2025-12-01', ?, ?)`,
    ws,
    clientId,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO task_links VALUES ('l1', ?, 'linear', 'ext-1', 'ENG-1', 'https://x', ?, 'done', 'Done', '{"keep":1}')`,
    task.id,
    T,
  )
  exec(
    repo,
    `INSERT INTO saved_views VALUES ('v1', ?, 'Monthly', '{}', '[]', 'overview', 0, ?, ?, NULL, NULL)`,
    ws,
    T,
    T,
  )
  exec(
    repo,
    `INSERT INTO invoice_exports VALUES ('i1', ?, '2026-01', 'lexware', 'X-1', 12345, 'EUR', ?, ?, NULL, NULL)`,
    clientId,
    T,
    T,
  )
}

const everything = (repo: TestSqlRepository) =>
  Object.fromEntries(DUMP_TABLES.map((t) => [t, rows(repo, `SELECT * FROM ${t} ORDER BY id`)]))

describe('dumping every table', () => {
  it('holds every column of every row, soft-deleted ones and unknown extras included', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const dump = await repo.dumpTables()

    expect(Object.keys(dump).sort()).toEqual([...DUMP_TABLES].sort())
    for (const table of DUMP_TABLES) {
      const stored = rows(repo, `SELECT * FROM ${table}`)
      expect(dump[table].rows, table).toHaveLength(stored.length)
      expect(dump[table].columns, table).toEqual(Object.keys(stored[0] ?? {}))
    }
    expect(dump.time_entries.rows).toHaveLength(2)
    const extra = dump.task_links.columns.indexOf('_extra')
    expect(dump.task_links.rows[0][extra]).toBe('{"keep":1}')
  })
})

describe('restoring a dump', () => {
  it('brings back exactly what was dumped, replacing what came after', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const before = everything(repo)
    const dump = await repo.dumpTables()

    // Work after the backup: another workspace, more time, an edit.
    const later = await makeTask(repo, await makeWorkspace(repo))
    await repo.createEntry({
      taskId: later.id,
      startTime: '2025-12-03T09:00:00.000Z',
      endTime: '2025-12-03T10:00:00.000Z',
      note: '',
    })
    exec(repo, `UPDATE tags SET name = 'renamed'`)

    const counts = await repo.restoreTables(dump)

    expect(everything(repo)).toEqual(before)
    expect(counts.time_entries).toBe(2)
    expect(counts.invoice_exports).toBe(1)
    expect(counts.working_days).toBe(1)
    expect(counts.agent_work).toBe(1)
    expect(counts.dashboard_widgets).toBe(1)
    expect(counts.notes).toBe(1)
  })

  it('restores into an empty database', async () => {
    const source = frozen().repo
    await seedEveryTable(source)
    const dump = await source.dumpTables()

    const { repo } = frozen()
    await repo.restoreTables(dump)
    expect(everything(repo)).toEqual(everything(source))
  })

  it('writes many rows (more than one statement holds)', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    for (let i = 0; i < 300; i++) {
      exec(
        repo,
        `INSERT INTO time_entries (id, task_id, start_time, end_time, duration_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, 60000, ?, ?)`,
        `e${i}`,
        task.id,
        T,
        T,
        T,
        T,
      )
    }
    const dump = await repo.dumpTables()
    exec(repo, 'DELETE FROM time_entries')
    await repo.restoreTables(dump)
    expect(scalar(repo, 'SELECT COUNT(*) FROM time_entries')).toBe(300)
  })

  it('leaves out the task numbers: they are the account’s, and the server gives them', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    exec(repo, 'UPDATE tasks SET number = 12 WHERE id = ?', task.id)
    const dump = await repo.dumpTables()

    const counts = await repo.restoreTables(dump)

    expect(counts.tasks).toBe(1)
    expect(scalar(repo, 'SELECT title FROM tasks WHERE id = ?', task.id)).toBe(task.title)
    expect(scalar(repo, 'SELECT number FROM tasks WHERE id = ?', task.id)).toBeNull()
  })

  it('gives a column the backup lacks its default', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const dump = await repo.dumpTables()
    const withoutIcon = dropColumn(dump, 'workspaces', 'icon')
    exec(repo, `UPDATE workspaces SET icon = 'star'`)

    await repo.restoreTables(withoutIcon)
    expect(scalar(repo, 'SELECT icon FROM workspaces')).toBe('')
  })

  it('refuses while sync is on, and changes nothing', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const dump = await repo.dumpTables()
    exec(repo, `UPDATE tags SET name = 'after'`)
    repo.database.exec(
      'CREATE TRIGGER sync_crud_tags_insert AFTER INSERT ON tags BEGIN SELECT 1; END',
    )
    const before = everything(repo)

    await expect(repo.restoreTables(dump)).rejects.toThrow(SYNC_ACTIVE_RESTORE)
    expect(everything(repo)).toEqual(before)
  })

  it('is not fooled by a trigger whose name only looks like one of sync’s', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const dump = await repo.dumpTables()
    // `_` is a LIKE wildcard: unescaped, `sync_crud_%` would match this name.
    repo.database.exec('CREATE TRIGGER syncXcrudXtags AFTER INSERT ON tags BEGIN SELECT 1; END')

    await expect(repo.restoreTables(dump)).resolves.toBeDefined()
  })

  it('refuses a backup with a column this version does not have, and changes nothing', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const before = everything(repo)
    const dump = await repo.dumpTables()
    const newer = addColumn(dump, 'tasks', 'priority', 3)

    await expect(repo.restoreTables(newer)).rejects.toThrow(NEWER_BACKUP)
    expect(everything(repo)).toEqual(before)
  })

  it('refuses rows whose references do not resolve, and changes nothing', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const before = everything(repo)
    const dump = await repo.dumpTables()
    const orphaned: TableDump = { ...dump, tasks: { ...dump.tasks, rows: [] } }

    await expect(repo.restoreTables(orphaned)).rejects.toThrow(BROKEN_REFERENCES)
    expect(everything(repo)).toEqual(before)
  })

  it('refuses a duplicate id, and changes nothing', async () => {
    const { repo } = frozen()
    await seedEveryTable(repo)
    const before = everything(repo)
    const dump = await repo.dumpTables()
    const twice: TableDump = {
      ...dump,
      tags: { ...dump.tags, rows: [...dump.tags.rows, ...dump.tags.rows] },
    }

    await expect(repo.restoreTables(twice)).rejects.toThrow()
    expect(everything(repo)).toEqual(before)
  })
})

function dropColumn(dump: TableDump, table: keyof TableDump, name: string): TableDump {
  const at = dump[table].columns.indexOf(name)
  return {
    ...dump,
    [table]: {
      columns: dump[table].columns.filter((_, i) => i !== at),
      rows: dump[table].rows.map((r) => r.filter((_, i) => i !== at)),
    },
  }
}

function addColumn(
  dump: TableDump,
  table: keyof TableDump,
  name: string,
  value: number,
): TableDump {
  return {
    ...dump,
    [table]: {
      columns: [...dump[table].columns, name],
      rows: dump[table].rows.map((r) => [...r, value]),
    },
  }
}
