import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { CATALOG_VERSION, type ComponentType } from '@/dashboard/catalog'
import { validateSpec, type SpecIssue, type WidgetSpec } from '@/dashboard/catalog/validateSpec'
import type { Widget, WidgetLayout } from '@/dashboard/widget'

// The tools the chat's model calls to build the dashboard. Every spec goes
// through the same validator the dashboard renders with; a refused spec comes
// back to the model as JSON Pointer issues to fix, and nothing is stored.

/** Where the chat reads and writes widgets: the synced table in the app. */
export interface WidgetStore {
  list(): Promise<Widget[]>
  create(widget: Omit<Widget, 'id'>): Promise<Widget>
  update(
    id: string,
    patch: Partial<Pick<Widget, 'title' | 'spec' | 'catalogVersion'>>,
  ): Promise<void>
  remove(id: string): Promise<void>
}

/** What a spec may point at by id, with names for the model to match. */
export interface IdLookups {
  clients: { id: string; name: string; hasGoals: boolean }[]
  projects: { id: string; name: string; clientId: string | null }[]
  tags: { id: string; name: string }[]
}

/** One change the chat made, for the panel to list under its answer. */
export type WidgetChange =
  | { kind: 'created'; id: string; title: string }
  | { kind: 'updated'; id: string; title: string }
  | { kind: 'deleted'; id: string; title: string }

export const GRID_COLUMNS = 12
const MAX_LOOKUPS = 200

/** A sensible first size per root component; the user resizes from there. */
const FIRST_SIZE: Record<ComponentType, { w: number; h: number }> = {
  Chart: { w: 6, h: 4 },
  Metric: { w: 3, h: 2 },
  GoalCard: { w: 4, h: 4 },
  Table: { w: 6, h: 5 },
  Row: { w: 6, h: 2 },
}

/** Below every widget there is, at the left edge. */
export function nextLayout(existing: readonly Widget[], spec: WidgetSpec): WidgetLayout {
  const rootType = spec.elements[spec.root]?.type as ComponentType
  const size = FIRST_SIZE[rootType] ?? { w: 6, h: 3 }
  const y = existing.reduce((bottom, w) => Math.max(bottom, w.layout.y + w.layout.h), 0)
  return { x: 0, y, w: Math.min(size.w, GRID_COLUMNS), h: size.h }
}

const elementInput = z.object({
  type: z.string().describe('A component of the catalog'),
  props: z.record(z.string(), z.unknown()),
  children: z.array(z.string()).optional(),
})

const specInput = z
  .object({
    root: z.string().describe('The key of the root element'),
    elements: z.record(z.string(), elementInput),
  })
  .describe('A json-render spec: a flat map of elements, see the catalog in the instructions')

const titleInput = z.string().min(1).max(80).describe('A short title for the widget')

type Refused = { ok: false; issues: SpecIssue[] }

function refused(issues: SpecIssue[]): Refused {
  return { ok: false, issues }
}

const notFound = (id: string): Refused =>
  refused([{ path: '', message: `no widget with id ${id}` }])

function capped<T>(items: readonly T[]): { items: T[]; more: number } {
  return { items: items.slice(0, MAX_LOOKUPS), more: Math.max(0, items.length - MAX_LOOKUPS) }
}

export function widgetTools(
  store: WidgetStore,
  lookups: () => IdLookups,
  onChange: (change: WidgetChange) => void,
): ToolSet {
  async function find(id: string): Promise<Widget | undefined> {
    return (await store.list()).find((w) => w.id === id)
  }

  return {
    list_widgets: tool({
      description: 'The widgets on the dashboard now, with their ids, titles and specs.',
      inputSchema: z.object({}),
      execute: async () =>
        (await store.list()).map(({ id, title, spec, layout }) => ({ id, title, spec, layout })),
    }),
    list_ids: tool({
      description:
        'The clients, projects and tags a spec may name by id (in a filter or a GoalCard). Only clients with hasGoals can show a GoalCard.',
      inputSchema: z.object({}),
      execute: async () => {
        const all = lookups()
        return {
          clients: capped(all.clients),
          projects: capped(all.projects),
          tags: capped(all.tags),
        }
      },
    }),
    create_widget: tool({
      description: 'Adds a widget to the dashboard. Answers ok, or the issues to fix.',
      inputSchema: z.object({ title: titleInput, spec: specInput }),
      execute: async ({ title, spec }) => {
        const check = validateSpec(spec)
        if (!check.ok) return refused(check.issues)
        const layout = nextLayout(await store.list(), check.spec)
        const created = await store.create({
          title,
          spec: check.spec,
          layout,
          catalogVersion: CATALOG_VERSION,
        })
        onChange({ kind: 'created', id: created.id, title })
        return { ok: true, id: created.id }
      },
    }),
    update_widget: tool({
      description: "Changes a widget's title, its spec, or both. Answers ok, or the issues to fix.",
      inputSchema: z.object({
        id: z.string(),
        title: titleInput.optional(),
        spec: specInput.optional(),
      }),
      execute: async ({ id, title, spec }) => {
        const current = await find(id)
        if (!current) return notFound(id)
        const patch: Parameters<WidgetStore['update']>[1] = {}
        if (title !== undefined) patch.title = title
        if (spec !== undefined) {
          const check = validateSpec(spec)
          if (!check.ok) return refused(check.issues)
          patch.spec = check.spec
          patch.catalogVersion = CATALOG_VERSION
        }
        await store.update(id, patch)
        onChange({ kind: 'updated', id, title: title ?? current.title })
        return { ok: true }
      },
    }),
    delete_widget: tool({
      description: 'Removes a widget from the dashboard. Only when the user asks for it.',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const current = await find(id)
        if (!current) return notFound(id)
        await store.remove(id)
        onChange({ kind: 'deleted', id, title: current.title })
        return { ok: true }
      },
    }),
  }
}
