// @vitest-environment node
// The summary the sync store compares to skip a reload after a checkpoint
// that carried nothing but a running timer's heartbeat.
import { describe, it, expect } from 'vitest'
import { SYNCED_TABLES } from '@/sync/tables'
import { exec, frozen, makeTask, makeWorkspace, rows } from './testing/fixtures'
import type { TestSqlRepository } from './testing/testRepository'
import {
  changedTables,
  HEARTBEAT_COLUMNS,
  RUNNING_ENTRY_COLUMNS,
  STAMPED_TABLES,
  TASK_LINK_COLUMNS,
  TASK_TAG_COLUMNS,
} from './dataFingerprint'

const LATER = '2026-01-02T00:00:00.000Z'

function columnsOf(repo: TestSqlRepository, table: string): string[] {
  return rows(repo, 'SELECT name FROM pragma_table_info(?) ORDER BY cid', table).map(
    (r) => r.name as string,
  )
}

async function withRunningEntry() {
  const { repo, tick } = frozen()
  const task = await makeTask(repo, await makeWorkspace(repo))
  const entry = await repo.startTimer(task.id, '', 'device-a')
  tick()
  return { repo, tick, task, entry }
}

describe('dataFingerprint', () => {
  it('covers every column of every synced table', async () => {
    const { repo } = frozen()
    const stamped: readonly string[] = STAMPED_TABLES
    const listed: Record<string, readonly string[]> = {
      time_entries: [...RUNNING_ENTRY_COLUMNS, ...HEARTBEAT_COLUMNS],
      task_links: TASK_LINK_COLUMNS,
      task_tags: TASK_TAG_COLUMNS,
    }
    for (const table of SYNCED_TABLES) {
      const columns = columnsOf(repo, table)
      if (stamped.includes(table)) {
        expect(columns, table).toContain('updated_at')
      } else {
        expect([...(listed[table] ?? [])].sort(), table).toEqual([...columns].sort())
      }
    }
  })

  it('does not move when a running timer banks its heartbeat', async () => {
    const { repo, tick, entry } = await withRunningEntry()
    const before = await repo.dataFingerprint()

    await repo.setEntryDuration(entry.id, 60_000, 'device-a')
    tick()
    await repo.setEntryDuration(entry.id, 120_000, 'device-a')

    expect(await repo.dataFingerprint()).toEqual(before)
  })

  it('moves when a running entry is edited, even with a heartbeat after the edit', async () => {
    const { repo, tick, entry } = await withRunningEntry()
    const before = await repo.dataFingerprint()

    exec(
      repo,
      `UPDATE time_entries SET note = 'Call', updated_at = ? WHERE id = ?`,
      LATER,
      entry.id,
    )
    tick()
    await repo.setEntryDuration(entry.id, 60_000, 'device-a')

    expect(await repo.dataFingerprint()).not.toEqual(before)
  })

  it('moves when another device claims a running entry', async () => {
    const { repo, entry } = await withRunningEntry()
    const before = await repo.dataFingerprint()

    exec(repo, `UPDATE time_entries SET owner_device_id = 'device-b' WHERE id = ?`, entry.id)

    expect(await repo.dataFingerprint()).not.toEqual(before)
  })

  it('moves when a timer starts or stops', async () => {
    const { repo, task, entry } = await withRunningEntry()
    const running = await repo.dataFingerprint()

    await repo.stopTimer(entry.id, 60_000)
    const stopped = await repo.dataFingerprint()
    expect(stopped).not.toEqual(running)

    await repo.startTimer(task.id, '', 'device-a')
    expect(await repo.dataFingerprint()).not.toEqual(stopped)
  })

  it('moves when a finished entry changes, whatever its updated_at', async () => {
    const { repo, task } = await withRunningEntry()
    const entry = await repo.createEntry({
      taskId: task.id,
      startTime: '2025-12-01T09:00:00.000Z',
      endTime: '2025-12-01T10:00:00.000Z',
      note: '',
    })
    const before = await repo.dataFingerprint()

    // A device with a slow clock: older than every other row.
    exec(
      repo,
      `UPDATE time_entries SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`,
      entry.id,
    )

    expect(await repo.dataFingerprint()).not.toEqual(before)
  })

  it.each(STAMPED_TABLES)('moves when a row of %s is written, added or removed', async (table) => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    await repo.addBreak('', '2025-12-02T12:00:00.000Z', '2025-12-02T12:30:00.000Z', 'Lunch')
    await repo.setWorkingDay('2025-12-06', true)
    exec(
      repo,
      `INSERT INTO client_goals VALUES ('g1', (SELECT id FROM clients), 'Minimum', 600, ?, ?, NULL, NULL)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO tags (id, workspace_id, name, color, created_at, updated_at) VALUES ('t1', (SELECT id FROM workspaces), 'x', '#000000', ?, ?)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO task_fields (id, workspace_id, label, type, created_at, updated_at) VALUES ('f1', (SELECT id FROM workspaces), 'Ticket', 'text', ?, ?)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO task_field_values (id, task_id, field_id, value, created_at, updated_at) VALUES ('vf1', ?, 'f1', '"A-1"', ?, ?)`,
      task.id,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO agent_work (id, agent, session_id, day, started_at, last_at, created_at, updated_at) VALUES ('aw:claude-code:2025-12-02:-:s', 'claude-code', 's', '2025-12-02', ?, ?, ?, ?)`,
      LATER,
      LATER,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO account_settings (id, name, value, created_at, updated_at) VALUES ('s1', 'breaks_enabled', 'true', ?, ?)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO dashboard_widgets (id, title, spec, layout, catalog_version, created_at, updated_at) VALUES ('dw1', 'Hours', '{}', '{"x":0,"y":0,"w":4,"h":2}', 1, ?, ?)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO notes (id, workspace_id, client_id, project_id, type, title, body, body_rev, note_date, created_at, updated_at) VALUES ('n1', (SELECT id FROM workspaces), NULL, NULL, 'normal', 'Call', 'Agreed', 'r1', '2025-12-01', ?, ?)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, created_at, updated_at) VALUES ('v1', (SELECT id FROM workspaces), 'v', '{}', 'task', ?, ?)`,
      LATER,
      LATER,
    )
    exec(
      repo,
      `INSERT INTO invoice_exports (id, client_id, month, external_id, total_cents, currency, created_at, updated_at) VALUES ('i1', (SELECT id FROM clients), '2025-12', 'x', 1, 'EUR', ?, ?)`,
      LATER,
      LATER,
    )
    expect(task.id).toBeTruthy()

    const before = await repo.dataFingerprint()
    exec(
      repo,
      `UPDATE ${table} SET updated_at = '2020-01-01T00:00:00.000Z' WHERE rowid = (SELECT min(rowid) FROM ${table})`,
    )
    const written = await repo.dataFingerprint()
    expect(written).not.toBe(before)

    exec(repo, 'PRAGMA foreign_keys = OFF')
    exec(repo, `DELETE FROM ${table} WHERE rowid = (SELECT min(rowid) FROM ${table})`)
    expect(await repo.dataFingerprint()).not.toEqual(written)
  })

  it.each([
    ['task_links', TASK_LINK_COLUMNS],
    ['task_tags', TASK_TAG_COLUMNS],
  ] as const)('moves when any column of %s changes', async (table, columns) => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    exec(repo, 'PRAGMA foreign_keys = OFF')
    exec(
      repo,
      `INSERT INTO task_links VALUES ('l1', ?, 'linear', 'e1', 'ABC-1', 'https://x', ?, NULL, NULL, NULL)`,
      task.id,
      LATER,
    )
    exec(repo, `INSERT INTO task_tags VALUES ('tt1', ?, 't1', NULL)`, task.id)

    for (const column of columns) {
      const before = await repo.dataFingerprint()
      exec(repo, `UPDATE ${table} SET ${column} = 'changed-${column}'`)
      expect(await repo.dataFingerprint(), column).not.toBe(before)
    }
  })

  it('says which tables changed, and only those', async () => {
    const { repo, tick } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    const before = (await repo.dataFingerprint())!
    expect(changedTables(before, (await repo.dataFingerprint())!)).toEqual(new Set())

    tick()
    await repo.updateTask({ ...task, title: 'Renamed' }, task)
    const renamed = (await repo.dataFingerprint())!
    expect(changedTables(before, renamed)).toEqual(new Set(['tasks']))

    await repo.startTimer(task.id, '', 'device-a')
    expect(changedTables(renamed, (await repo.dataFingerprint())!)).toEqual(
      new Set(['time_entries']),
    )
  })
})
