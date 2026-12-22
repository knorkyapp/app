import { computed } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import type { DateRange, EntryQuery, GroupDimension, ReportMode } from '@/domain/types'
import { entryQuerySchema, savedViewGroupBySchema } from '@/domain/schemas'
import type { WeekStart } from '@/utils/formatLocale'
import { startOfWeek } from '@/utils/week'
import { clockNow } from '@/utils/clock'

// The report page keeps all its state in the URL: every filter, the range,
// the grouping and the mode round-trip through it, so any view is
// deep-linkable and applying a saved view is just a navigation.

export const RANGE_PRESETS = ['thisMonth', 'lastMonth', 'thisWeek', 'last7Days', 'custom'] as const
export type RangePreset = (typeof RANGE_PRESETS)[number]

// Lives in the domain because a saved view persists it; re-exported here so the
// report's own modules keep importing their vocabulary from one place.
export type { ReportMode }

const iso = (d: Date): string => d.toISOString()
const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate())

export function presetRange(
  preset: RangePreset,
  now: Date,
  weekStart: WeekStart = 'monday',
): DateRange {
  const today = startOfDay(now)
  switch (preset) {
    case 'lastMonth':
      return {
        from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: iso(new Date(now.getFullYear(), now.getMonth(), 1)),
      }
    case 'thisWeek': {
      const first = startOfWeek(now, weekStart)
      const next = new Date(first)
      next.setDate(first.getDate() + 7)
      return { from: iso(first), to: iso(next) }
    }
    case 'last7Days': {
      const from = new Date(today)
      from.setDate(today.getDate() - 6)
      const to = new Date(today)
      to.setDate(today.getDate() + 1) // exclusive end: include all of today
      return { from: iso(from), to: iso(to) }
    }
    case 'thisMonth':
    case 'custom':
    default:
      return {
        from: iso(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: iso(new Date(now.getFullYear(), now.getMonth() + 1, 1)),
      }
  }
}

const list = (raw: unknown): string[] =>
  typeof raw === 'string' && raw.length ? raw.split(',').filter(Boolean) : []

export function queryFromRoute(
  routeQuery: Record<string, unknown>,
  now: Date = new Date(clockNow()),
): { query: EntryQuery; dimensions: GroupDimension[]; mode: ReportMode } {
  const fallback = presetRange('thisMonth', now)
  const candidate = {
    from: typeof routeQuery.from === 'string' ? routeQuery.from : fallback.from,
    to: typeof routeQuery.to === 'string' ? routeQuery.to : fallback.to,
    workspaceIds: list(routeQuery.workspaces),
    clientIds: list(routeQuery.clients),
    projectIds: list(routeQuery.projects),
    taskIds: list(routeQuery.tasks),
    tagIds: list(routeQuery.tags),
    billable:
      routeQuery.billable === 'true' ? true : routeQuery.billable === 'false' ? false : undefined,
    text: typeof routeQuery.text === 'string' ? routeQuery.text : '',
    includeArchived: routeQuery.archived === 'true',
  }

  // a hand-edited or stale URL must degrade to this month, never to an error page
  const parsed = entryQuerySchema.safeParse(candidate)
  const query = parsed.success ? parsed.data : entryQuerySchema.parse({ ...candidate, ...fallback })

  const requested = list(routeQuery.group)
  const dimensions = savedViewGroupBySchema.safeParse(requested)
  const clean = savedViewGroupBySchema.safeParse(
    requested.filter((d) => savedViewGroupBySchema.safeParse([d]).success),
  )

  return {
    query,
    dimensions: dimensions.success
      ? dimensions.data
      : clean.success
        ? clean.data
        : (['client'] as GroupDimension[]),
    mode: routeQuery.mode === 'detailed' ? 'detailed' : 'overview',
  }
}

export function routeQueryFrom(
  query: EntryQuery,
  dimensions: GroupDimension[],
  mode: ReportMode,
): Record<string, string> {
  const out: Record<string, string> = {
    from: query.from,
    to: query.to,
    group: dimensions.join(','),
  }
  const put = (key: string, value: string[] | undefined) => {
    if (value && value.length) out[key] = value.join(',')
  }
  put('workspaces', query.workspaceIds)
  put('clients', query.clientIds)
  put('projects', query.projectIds)
  put('tasks', query.taskIds)
  put('tags', query.tagIds)
  if (query.billable !== undefined) out.billable = String(query.billable)
  if (query.text) out.text = query.text
  if (query.includeArchived) out.archived = 'true'
  if (mode === 'detailed') out.mode = mode
  return out
}

/**
 * Every query key the report owns — the exact set `routeQueryFrom` can emit.
 *
 * `apply` clears these before merging the new ones in, so dropping a filter
 * really removes it. Anything NOT listed here belongs to whatever is framing
 * the report and is preserved untouched. Keep in step with `routeQueryFrom`;
 * the test suite pins that they agree.
 */
export const REPORT_QUERY_KEYS = [
  'from',
  'to',
  'group',
  'workspaces',
  'clients',
  'projects',
  'tasks',
  'tags',
  'billable',
  'text',
  'archived',
  'mode',
] as const

/**
 * Stable, order-independent serialisation of a report state.
 *
 * Two states that produce the same URL are the same report, whichever order
 * their keys happen to be built in — which is what lets a saved view be
 * recognised as "the one currently on screen" without tracking an applied id
 * in the URL.
 */
export function reportStateKey(
  query: EntryQuery,
  dimensions: GroupDimension[],
  mode: ReportMode,
): string {
  const q = routeQueryFrom(query, dimensions, mode)
  return Object.keys(q)
    .sort()
    .map((k) => `${k}=${q[k]}`)
    .join('&')
}

/** Reactive view of the report state, written straight back into the URL. */
export function useReportQuery() {
  const route = useRoute()
  const router = useRouter()
  const state = computed(() => queryFromRoute(route.query as Record<string, unknown>))

  /**
   * Write the whole report state back into the URL, preserving foreign keys.
   *
   * The report renders both as its own page and inside the side panel, where
   * the route also carries `panel` (and `from` after a full-screen hand-off).
   * Replacing the query wholesale would drop those and close the panel on the
   * first filter change — so only the report's own keys are cleared.
   */
  function apply(query: EntryQuery, dimensions: GroupDimension[], mode: ReportMode) {
    const foreign: LocationQueryRaw = { ...route.query }
    for (const key of REPORT_QUERY_KEYS) delete foreign[key]
    // A choice is a history step, so Back undoes it; the text filter, typed
    // letter by letter, changes the entry instead.
    const before = state.value
    const typing =
      before.mode === mode &&
      before.dimensions.join() === dimensions.join() &&
      JSON.stringify({ ...before.query, text: '' }) === JSON.stringify({ ...query, text: '' })
    const to = { query: { ...foreign, ...routeQueryFrom(query, dimensions, mode) } }
    void (typing ? router.replace(to) : router.push(to))
  }

  return { state, apply }
}
