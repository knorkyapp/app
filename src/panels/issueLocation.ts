import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import type { IssueSource } from '@/integrations/issues/types'
import { ISSUES_PANEL_ID } from './registry'

/**
 * Where "show this issue" lives: in the query, beside the panel's own
 * visibility. Shared by every place that opens one (the badge on a task, a row
 * in the panel's list) so they cannot disagree about the parameter names.
 *
 * The source travels with the id because an externalId only means something to
 * the provider that issued it — the same string could name a Linear issue and a
 * GitHub one.
 *
 * The rest of the current query is carried over, so opening an issue never
 * discards state the route was already holding.
 */
export function issueLocation(
  current: LocationQuery,
  source: IssueSource,
  externalId: string,
): LocationQueryRaw {
  return { ...current, panel: ISSUES_PANEL_ID, issue: externalId, issueSource: source }
}
