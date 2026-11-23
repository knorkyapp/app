import { describe, it, expect } from 'vitest'
import type { Clock, IdGen, Repository } from './Repository'
import type { NewDashboardWidget } from '@/domain/dashboardWidgets'

const SPEC = { root: 'card', elements: { card: { type: 'Card', props: {}, children: [] } } }

const widget = (over: Partial<NewDashboardWidget> = {}): NewDashboardWidget => ({
  title: 'Hours this week',
  spec: SPEC,
  layout: { x: 0, y: 0, w: 4, h: 2 },
  catalogVersion: 1,
  ...over,
})

/** Dashboard-widget storage, run against both adapters: they must not drift apart. */
export function dashboardWidgetsContract(
  name: string,
  createRepo: (deps?: { clock?: Clock; ids?: IdGen }) => Repository,
): void {
  function fixtures() {
    let t = Date.parse('2026-11-22T10:00:00.000Z')
    const clock: Clock = { nowIso: () => new Date(t).toISOString() }
    let n = 0
    const ids: IdGen = { next: () => `dw-${++n}` }
    return { repo: createRepo({ clock, ids }), advance: (ms: number) => (t += ms) }
  }

  describe(`${name} — dashboard widgets`, () => {
    it('has none to begin with', async () => {
      expect(await fixtures().repo.listDashboardWidgets()).toEqual([])
    })

    it('hands a new widget back exactly as given, spec and layout parsed', async () => {
      const { repo } = fixtures()
      const created = await repo.createDashboardWidget(widget({ title: '  Hours  ' }))
      expect(created).toEqual({
        id: 'dw-1',
        title: 'Hours',
        layout: { x: 0, y: 0, w: 4, h: 2 },
        catalogVersion: 1,
        spec: SPEC,
      })
      expect(await repo.listDashboardWidgets()).toEqual([created])
    })

    it('lists the widgets oldest first', async () => {
      const { repo, advance } = fixtures()
      await repo.createDashboardWidget(widget({ title: 'First' }))
      advance(60_000)
      await repo.createDashboardWidget(widget({ title: 'Second' }))
      expect((await repo.listDashboardWidgets()).map((w) => w.title)).toEqual(['First', 'Second'])
    })

    it('changes only the fields a patch names', async () => {
      const { repo } = fixtures()
      const created = await repo.createDashboardWidget(widget())
      const moved = await repo.updateDashboardWidget(created.id, {
        layout: { x: 4, y: 1, w: 2, h: 2 },
      })
      expect(moved).toEqual({ ...created, layout: { x: 4, y: 1, w: 2, h: 2 } })
      const rewritten = await repo.updateDashboardWidget(created.id, {
        title: 'Hours by client',
        spec: { root: 'x', elements: {} },
        catalogVersion: 2,
      })
      expect(rewritten).toEqual({
        id: created.id,
        title: 'Hours by client',
        layout: { x: 4, y: 1, w: 2, h: 2 },
        catalogVersion: 2,
        spec: { root: 'x', elements: {} },
      })
      expect(await repo.listDashboardWidgets()).toEqual([rewritten])
    })

    it('soft-deletes a widget: it leaves the list and cannot be changed', async () => {
      const { repo } = fixtures()
      const kept = await repo.createDashboardWidget(widget({ title: 'Kept' }))
      const gone = await repo.createDashboardWidget(widget({ title: 'Gone' }))
      await repo.deleteDashboardWidget(gone.id)
      expect(await repo.listDashboardWidgets()).toEqual([kept])
      await expect(repo.updateDashboardWidget(gone.id, { title: 'Back' })).rejects.toThrow(
        'not found',
      )
      await expect(repo.deleteDashboardWidget(gone.id)).rejects.toThrow('not found')
    })

    it('refuses a widget it could not store or lay out', async () => {
      const { repo } = fixtures()
      await expect(repo.createDashboardWidget(widget({ title: ' ' }))).rejects.toThrow()
      await expect(
        repo.createDashboardWidget(widget({ layout: { x: 0, y: 0, w: 0, h: 2 } })),
      ).rejects.toThrow()
      await expect(
        repo.createDashboardWidget(widget({ layout: { x: -1, y: 0, w: 1, h: 1 } })),
      ).rejects.toThrow()
      await expect(repo.createDashboardWidget(widget({ catalogVersion: 0 }))).rejects.toThrow()
      await expect(repo.createDashboardWidget(widget({ spec: undefined }))).rejects.toThrow(
        'spec must be JSON',
      )
      await expect(
        repo.createDashboardWidget(widget({ spec: 'x'.repeat(300 * 1024) })),
      ).rejects.toThrow('spec is too large')
      expect(await repo.listDashboardWidgets()).toEqual([])
    })

    it('refuses a change to a widget that does not exist', async () => {
      await expect(
        fixtures().repo.updateDashboardWidget('missing', { title: 'x' }),
      ).rejects.toThrow('dashboard widget missing not found')
    })
  })
}
