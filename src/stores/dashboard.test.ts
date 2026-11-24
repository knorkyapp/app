// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { CHART_SPEC } from '@/ai/testing'
import { useDashboardStore } from './dashboard'

const NEW = {
  title: 'Hours',
  spec: CHART_SPEC,
  layout: { x: 0, y: 0, w: 6, h: 4 },
  catalogVersion: 1,
}

describe('the dashboard store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('shows what the chat creates at once, and keeps it in the table', async () => {
    const dashboard = useDashboardStore()
    const created = await dashboard.widgetStore.create(NEW)
    expect(dashboard.widgets.map((w) => w.id)).toEqual([created.id])

    setActivePinia(createPinia())
    const again = useDashboardStore()
    await again.load()
    expect(again.widgets).toEqual([expect.objectContaining({ ...NEW, id: created.id })])
  })

  it('moves and removes widgets', async () => {
    const dashboard = useDashboardStore()
    const a = await dashboard.widgetStore.create(NEW)
    const b = await dashboard.widgetStore.create({ ...NEW, title: 'Other' })
    await dashboard.move([{ id: a.id, layout: { x: 6, y: 0, w: 6, h: 4 } }])
    expect(dashboard.widgets.find((w) => w.id === a.id)?.layout.x).toBe(6)
    await dashboard.remove(b.id)
    expect(dashboard.widgets.map((w) => w.title)).toEqual(['Hours'])
  })

  it('lets the chat rename a widget', async () => {
    const dashboard = useDashboardStore()
    const a = await dashboard.widgetStore.create(NEW)
    await dashboard.widgetStore.update(a.id, { title: 'Renamed' })
    expect((await dashboard.widgetStore.list())[0].title).toBe('Renamed')
  })

  describe('the client page slot', () => {
    it('is empty until a widget is put there, and syncs with the account', async () => {
      const dashboard = useDashboardStore()
      const a = await dashboard.widgetStore.create(NEW)
      expect(dashboard.clientSlotWidget).toBeNull()
      dashboard.setClientSlot(a.id)
      expect(dashboard.clientSlotWidget?.id).toBe(a.id)
      await new Promise((r) => setTimeout(r, 0)) // the setting is written in the background

      setActivePinia(createPinia())
      const again = useDashboardStore()
      await again.load()
      expect(again.clientSlotWidget?.id).toBe(a.id)
    })

    it('goes back to the goal card when its widget is removed', async () => {
      const dashboard = useDashboardStore()
      const a = await dashboard.widgetStore.create(NEW)
      dashboard.setClientSlot(a.id)
      await dashboard.remove(a.id)
      expect(dashboard.clientSlotWidget).toBeNull()
    })

    it('goes back to the goal card on request', async () => {
      const dashboard = useDashboardStore()
      const a = await dashboard.widgetStore.create(NEW)
      dashboard.setClientSlot(a.id)
      dashboard.setClientSlot(null)
      expect(dashboard.clientSlotWidget).toBeNull()
    })
  })
})
