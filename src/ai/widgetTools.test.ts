// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Widget } from '@/dashboard/widget'
import { CHART_SPEC, memoryWidgetStore, NO_LOOKUPS } from './testing'
import { nextLayout, widgetTools, type IdLookups, type WidgetChange } from './widgetTools'

type Exec = (input: unknown) => Promise<unknown>

function setup(initial: Widget[] = [], lookups: IdLookups = NO_LOOKUPS) {
  const store = memoryWidgetStore(initial)
  const changes: WidgetChange[] = []
  const tools = widgetTools(
    store,
    () => lookups,
    (c) => changes.push(c),
  )
  const run = (name: string, input: unknown) =>
    (tools[name].execute as unknown as (i: unknown, o: unknown) => Promise<unknown>)(input, {
      toolCallId: 't',
      messages: [],
    })
  return { store, changes, run: run as (name: string, input: unknown) => ReturnType<Exec> }
}

const existing: Widget = {
  id: 'old',
  title: 'Old',
  layout: { x: 0, y: 0, w: 6, h: 4 },
  catalogVersion: 1,
  spec: CHART_SPEC,
}

describe('widget tools', () => {
  it('refuses an invalid spec with the pointer to fix, and stores nothing', async () => {
    const { store, changes, run } = setup()
    const answer = await run('create_widget', {
      title: 'Bad',
      spec: { root: 'x', elements: { x: { type: 'Heatmap', props: {} } } },
    })
    expect(answer).toEqual({
      ok: false,
      issues: [expect.objectContaining({ path: '/elements/x/type' })],
    })
    expect(store.widgets).toEqual([])
    expect(changes).toEqual([])
  })

  it('places a new widget below the others', async () => {
    const { store, run } = setup([existing])
    expect(await run('create_widget', { title: 'New', spec: CHART_SPEC })).toEqual({
      ok: true,
      id: 'w1',
    })
    expect(store.widgets[1].layout).toEqual({ x: 0, y: 4, w: 6, h: 4 })
  })

  it('changes a title without touching the spec, and checks a new spec', async () => {
    const { store, changes, run } = setup([existing])
    expect(await run('update_widget', { id: 'old', title: 'Renamed' })).toEqual({ ok: true })
    expect(store.widgets[0]).toMatchObject({ title: 'Renamed', spec: CHART_SPEC })
    const bad = await run('update_widget', { id: 'old', spec: { root: 'nope', elements: {} } })
    expect(bad).toMatchObject({ ok: false })
    expect(store.widgets[0].spec).toEqual(CHART_SPEC)
    expect(changes).toEqual([{ kind: 'updated', id: 'old', title: 'Renamed' }])
  })

  it('deletes a widget, and says so when the id is unknown', async () => {
    const { store, changes, run } = setup([existing])
    expect(await run('delete_widget', { id: 'missing' })).toMatchObject({ ok: false })
    expect(await run('delete_widget', { id: 'old' })).toEqual({ ok: true })
    expect(store.widgets).toEqual([])
    expect(changes).toEqual([{ kind: 'deleted', id: 'old', title: 'Old' }])
  })

  it('lists the ids a spec may use, capped', async () => {
    const clients = Array.from({ length: 205 }, (_, i) => ({
      id: `c${i}`,
      name: `Client ${i}`,
      hasGoals: i === 0,
    }))
    const { run } = setup([], { clients, projects: [], tags: [] })
    const answer = (await run('list_ids', {})) as { clients: { items: unknown[]; more: number } }
    expect(answer.clients.items).toHaveLength(200)
    expect(answer.clients.more).toBe(5)
  })
})

describe('nextLayout', () => {
  it('sizes by the root component and starts at the top of an empty grid', () => {
    const metric = { root: 'm', elements: { m: { type: 'Metric', props: {} } } }
    expect(nextLayout([], metric)).toEqual({ x: 0, y: 0, w: 3, h: 2 })
  })
})
