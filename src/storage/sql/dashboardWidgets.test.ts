// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createTestSqlRepository, type TestSqlRepository } from './testing/testRepository'
import { exec, rows } from './testing/fixtures'
import { FALLBACK_WIDGET_LAYOUT } from '@/domain/dashboardWidgets'

function sqlRepo() {
  let t = Date.parse('2026-11-22T10:00:00.000Z')
  let n = 0
  const repo = createTestSqlRepository({
    clock: { nowIso: () => new Date(t).toISOString() },
    ids: { next: () => `dw-${++n}` },
  })
  return { repo, advance: (ms: number) => (t += ms) }
}

const stored = (repo: TestSqlRepository, id: string) =>
  rows(repo, 'SELECT * FROM dashboard_widgets WHERE id = ?', id)[0]

const NEW = {
  title: 'Hours',
  spec: { root: 'a', elements: {} },
  layout: { x: 0, y: 0, w: 4, h: 2 },
  catalogVersion: 1,
}

describe('dashboard widgets in SQL', () => {
  it('stores spec and layout as JSON text and the catalog version as a number', async () => {
    const { repo } = sqlRepo()
    const w = await repo.createDashboardWidget(NEW)
    expect(stored(repo, w.id)).toMatchObject({
      title: 'Hours',
      spec: '{"root":"a","elements":{}}',
      layout: '{"x":0,"y":0,"w":4,"h":2}',
      catalog_version: 1,
      created_at: '2026-11-22T10:00:00.000Z',
      updated_at: '2026-11-22T10:00:00.000Z',
      deleted_at: null,
    })
  })

  it('writes nothing for a patch that changes nothing, so nothing uploads', async () => {
    const { repo, advance } = sqlRepo()
    const w = await repo.createDashboardWidget(NEW)
    advance(60_000)
    await repo.updateDashboardWidget(w.id, { layout: { ...NEW.layout }, title: 'Hours' })
    expect(stored(repo, w.id).updated_at).toBe('2026-11-22T10:00:00.000Z')
    await repo.updateDashboardWidget(w.id, { title: 'Hours by day' })
    expect(stored(repo, w.id).updated_at).toBe('2026-11-22T10:01:00.000Z')
  })

  it('stamps a delete and keeps the row, so the delete syncs', async () => {
    const { repo, advance } = sqlRepo()
    const w = await repo.createDashboardWidget(NEW)
    advance(60_000)
    await repo.deleteDashboardWidget(w.id)
    expect(stored(repo, w.id)).toMatchObject({
      deleted_at: '2026-11-22T10:01:00.000Z',
      updated_at: '2026-11-22T10:01:00.000Z',
    })
  })

  it('lists a row it cannot read: no spec, and the fallback place', async () => {
    const { repo } = sqlRepo()
    exec(
      repo,
      `INSERT INTO dashboard_widgets (id, title, spec, layout, catalog_version, created_at, updated_at)
       VALUES ('odd', 'Odd', 'not json', '{"x":"a"}', 3, 't', 't')`,
    )
    expect(await repo.listDashboardWidgets()).toEqual([
      { id: 'odd', title: 'Odd', layout: FALLBACK_WIDGET_LAYOUT, catalogVersion: 3, spec: null },
    ])
  })
})
