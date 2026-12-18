import type { LocationQueryValue, RouteLocationRaw } from 'vue-router'

/**
 * Where a note opens: its page, with the side panel that is open (`?panel=`)
 * kept open beside it, so a note picked from the notes panel leaves the list
 * in view.
 */
export function noteRoute(
  id: string,
  panel: LocationQueryValue | LocationQueryValue[] | undefined,
): RouteLocationRaw {
  const path = `/notes/${id}`
  return typeof panel === 'string' && panel !== '' ? { path, query: { panel } } : path
}
