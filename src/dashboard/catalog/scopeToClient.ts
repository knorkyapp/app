import type { WidgetElement, WidgetSpec } from './validateSpec'

// A dashboard widget shown at the top of a client's page shows that client's
// numbers: the page swaps whatever clients the widget names for its own. A
// project filter is dropped with them, since a project belongs to one client
// and the widget is reused on every client's page. The other filters (tags,
// billable, linked issue) stay. The stored spec is not changed.

function scopeSource(source: unknown, clientId: string): unknown {
  if (typeof source !== 'object' || source === null) return source
  const { filter, ...rest } = source as { filter?: Record<string, unknown> }
  const kept = Object.entries(filter ?? {}).filter(([key]) => key !== 'projectIds')
  return { ...rest, filter: { ...Object.fromEntries(kept), clientIds: [clientId] } }
}

function scopeElement(element: WidgetElement, clientId: string): WidgetElement {
  if (element.type === 'GoalCard') return { ...element, props: { ...element.props, clientId } }
  if (!('source' in element.props)) return element
  return {
    ...element,
    props: { ...element.props, source: scopeSource(element.props.source, clientId) },
  }
}

/** A copy of a checked spec whose every element reads only `clientId`'s data. */
export function scopeToClient(spec: WidgetSpec, clientId: string): WidgetSpec {
  const elements = Object.fromEntries(
    Object.entries(spec.elements).map(([key, el]) => [key, scopeElement(el, clientId)]),
  )
  return { ...spec, elements }
}
