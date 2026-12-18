// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_WORKSPACE_NAMES,
  localRowCount,
  queueBackfill,
  queueBackfillRows,
} from './backfill'
import { i18n } from '@/i18n'
import { SYNCED_TABLES } from './tables'
import { openFakeSyncDb, type FakeSyncDb } from './testing/fakeSyncDb'

function insert(db: FakeSyncDb, sql: string) {
  db.raw.exec(sql)
}

const queued = (db: FakeSyncDb) =>
  db.raw
    .prepare('SELECT op, id, type, data, metadata FROM powersync_crud ORDER BY seq')
    .all() as Array<{
    op: string
    id: string
    type: string
    data: string
    metadata: string
  }>

const STAMP = "'2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'"

function everyTable(db: FakeSyncDb) {
  insert(
    db,
    `INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES ('w', 'WS', '#000000', ${STAMP});
     INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at) VALUES ('c', 'w', 'C', '#000000', ${STAMP});
     INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at) VALUES ('g', 'c', 'Retainer', 600, ${STAMP});
     INSERT INTO projects (id, workspace_id, client_id, name, color, created_at, updated_at) VALUES ('p', 'w', 'c', 'P', '#000000', ${STAMP});
     INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t', 'p', 'T', ${STAMP});
     INSERT INTO time_entries (id, task_id, start_time, created_at, updated_at) VALUES ('e', 't', '2026-01-01T09:00:00.000Z', ${STAMP});
     INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at) VALUES ('t:github', 't', 'github', '42', '#42', 'https://x', 'now');
     INSERT INTO tags (id, workspace_id, name, color, created_at, updated_at) VALUES ('tag', 'w', 'urgent', '#000000', ${STAMP});
     INSERT INTO task_tags (id, task_id, tag_id) VALUES ('t:tag', 't', 'tag');
     INSERT INTO task_fields (id, workspace_id, label, type, created_at, updated_at) VALUES ('f', 'w', 'Ticket', 'text', ${STAMP});
     INSERT INTO task_field_values (id, task_id, field_id, value, created_at, updated_at) VALUES ('t:f', 't', 'f', '"A-1"', ${STAMP});
     INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, created_at, updated_at) VALUES ('v', 'w', 'V', '{}', 'client', ${STAMP});
     INSERT INTO invoice_exports (id, client_id, month, provider, external_id, total_cents, currency, created_at, updated_at) VALUES ('i', 'c', '2026-01', 'lexware', 'inv-1', 1, 'EUR', ${STAMP});
     INSERT INTO breaks (id, start_time, created_at, updated_at) VALUES ('b', '2026-01-01T12:00:00.000Z', ${STAMP});
     INSERT INTO working_days (id, day, working, created_at, updated_at) VALUES ('d', '2026-01-03', 1, ${STAMP});
     INSERT INTO agent_work (id, agent, session_id, day, started_at, last_at, created_at, updated_at) VALUES ('aw:claude-code:2026-01-01:-:s', 'claude-code', 's', '2026-01-01', 'now', 'now', ${STAMP});
     INSERT INTO account_settings (id, name, value, created_at, updated_at) VALUES ('s', 'breaks_enabled', 'true', ${STAMP});
     INSERT INTO dashboard_widgets (id, title, spec, layout, catalog_version, created_at, updated_at) VALUES ('dw', 'Hours', '{}', '{"x":0,"y":0,"w":4,"h":2}', 1, ${STAMP});
     INSERT INTO notes (id, workspace_id, client_id, project_id, type, title, body, body_rev, note_date, created_at, updated_at) VALUES ('n', 'w', 'c', NULL, 'normal', 'Call', 'Agreed', 'r1', '2026-01-01', ${STAMP});`,
  )
}

describe('the back-fill', () => {
  it('queues exactly one back-fill PUT per row, in every table, parents first', async () => {
    const db = await openFakeSyncDb()
    everyTable(db)
    expect(await queueBackfill(db.sql, db.columns)).toBe(19)
    const entries = queued(db)
    expect(entries.map((e) => e.type)).toEqual([...SYNCED_TABLES])
    expect(entries.every((e) => e.op === 'PUT' && e.metadata === 'backfill')).toBe(true)
  })

  it('names every synced column in the data, never id or _extra', async () => {
    const db = await openFakeSyncDb()
    everyTable(db)
    await queueBackfill(db.sql, db.columns)
    const workspace = queued(db).find((e) => e.type === 'workspaces')!
    expect(Object.keys(JSON.parse(workspace.data)).sort()).toEqual(
      db.columns
        .get('workspaces')!
        .map((c) => c.name)
        .filter((n) => n !== 'id' && n !== '_extra')
        .sort(),
    )
  })

  it('queues a parent task before a subtask that was created earlier', async () => {
    const db = await openFakeSyncDb()
    insert(
      db,
      `INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES ('w', 'WS', '#000000', ${STAMP});
       INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at) VALUES ('p', 'w', 'P', '#000000', ${STAMP});
       INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('sub', 'p', 'S', ${STAMP});
       INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('parent', 'p', 'P', ${STAMP});
       INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('top', 'p', 'T', ${STAMP});
       UPDATE tasks SET parent_id = 'parent' WHERE id = 'sub';
       UPDATE tasks SET parent_id = 'top' WHERE id = 'parent';`,
    )
    await queueBackfill(db.sql, db.columns)
    expect(
      queued(db)
        .filter((e) => e.type === 'tasks')
        .map((e) => e.id),
    ).toEqual(['top', 'parent', 'sub'])
  })

  it('queues a soft-deleted row with its deleted_at', async () => {
    const db = await openFakeSyncDb()
    insert(
      db,
      `INSERT INTO workspaces (id, name, color, created_at, updated_at, deleted_at) VALUES ('w', 'WS', '#000000', ${STAMP}, 'gone')`,
    )
    await queueBackfill(db.sql, db.columns)
    expect(JSON.parse(queued(db)[0].data).deleted_at).toBe('gone')
  })

  it('queues only the given rows that still exist, parents first', async () => {
    const db = await openFakeSyncDb()
    everyTable(db)
    const n = await queueBackfillRows(db.sql, db.columns, [
      ['clients', 'c'],
      ['workspaces', 'w'],
      ['clients', 'gone'],
    ])
    expect(n).toBe(2)
    expect(queued(db).map((e) => [e.type, e.id])).toEqual([
      ['workspaces', 'w'],
      ['clients', 'c'],
    ])
  })
})

describe('counting local rows', () => {
  const seed = (db: FakeSyncDb, extra = '', name: string = DEFAULT_WORKSPACE_NAMES[0]) =>
    insert(
      db,
      `INSERT INTO workspaces (id, name, color, created_at, updated_at${extra ? ', hourly_rate_cents' : ''})
       VALUES ('w', '${name}', '#3257e8', ${STAMP}${extra ? `, ${extra}` : ''})`,
    )

  it.each(DEFAULT_WORKSPACE_NAMES)(
    'treats the lone untouched default workspace "%s" as empty',
    async (name) => {
      const db = await openFakeSyncDb()
      seed(db, '', name)
      expect(await localRowCount(db.sql)).toBe(0)
    },
  )

  it('knows the default workspace name in every language', () => {
    for (const locale of i18n.global.availableLocales) {
      expect(DEFAULT_WORKSPACE_NAMES).toContain(
        i18n.global.t('workspace.defaultName', {}, { locale }),
      )
    }
  })

  it('counts it once it is renamed, edited, given a rate, or not alone', async () => {
    const renamed = await openFakeSyncDb()
    seed(renamed)
    renamed.raw.exec("UPDATE workspaces SET name = 'Consulting'")
    expect(await localRowCount(renamed.sql)).toBe(1)

    const edited = await openFakeSyncDb()
    seed(edited)
    edited.raw.exec("UPDATE workspaces SET updated_at = '2099-01-01T00:00:00.000Z'")
    expect(await localRowCount(edited.sql)).toBe(1)

    const rated = await openFakeSyncDb()
    seed(rated, '9000')
    expect(await localRowCount(rated.sql)).toBe(1)

    const withClient = await openFakeSyncDb()
    seed(withClient)
    withClient.raw.exec(
      `INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at) VALUES ('c', 'w', 'C', '#000000', ${STAMP})`,
    )
    expect(await localRowCount(withClient.sql)).toBe(2)
  })
})
