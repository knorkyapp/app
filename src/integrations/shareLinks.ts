import { parse } from '@/sync/apiClient'
import type { AccountApi } from './accountApi'

/**
 * The account's links for its clients (`/account/share-links`): whoever has a
 * client's link sees that client's read-only page. One link per client. A
 * failure is the `ApiError` the account API throws; a 402 means the plan has
 * no share links, a 503 that the server is not set up for them.
 */

export interface ShareChoices {
  showAmounts: boolean
  showGoals: boolean
  /** The earliest month the page shows, YYYY-MM. */
  startMonth: string
  /** The IANA zone the page counts months in. */
  timezone: string
}

export interface ShareLink extends ShareChoices {
  clientId: string
  /** null: the server can no longer open the token; make a new link. */
  url: string | null
  lastViewedAt: string | null
}

interface LinkRow {
  client_id: string
  url: string | null
  show_amounts: boolean
  show_goals: boolean
  start_month: string
  timezone: string
  last_viewed_at: string | null
}

const PATH = '/account/share-links'

function fromRow(row: LinkRow): ShareLink {
  return {
    clientId: row.client_id,
    url: row.url,
    showAmounts: row.show_amounts,
    showGoals: row.show_goals,
    startMonth: row.start_month,
    timezone: row.timezone,
    lastViewedAt: row.last_viewed_at,
  }
}

export async function listShareLinks(api: AccountApi): Promise<ShareLink[]> {
  const answer = parse<{ links: LinkRow[] }>(await api.send(PATH, { method: 'GET' }))
  return answer.links.map(fromRow)
}

/** Makes the client's link, or changes its choices; a link already sent keeps working. */
export async function saveShareLink(
  api: AccountApi,
  clientId: string,
  choices: ShareChoices,
): Promise<ShareLink> {
  const answer = parse<LinkRow>(
    await api.send(`${PATH}/${encodeURIComponent(clientId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        show_amounts: choices.showAmounts,
        show_goals: choices.showGoals,
        start_month: choices.startMonth,
        timezone: choices.timezone,
      }),
    }),
  )
  return fromRow(answer)
}

export async function revokeShareLink(api: AccountApi, clientId: string): Promise<void> {
  await api.send(`${PATH}/${encodeURIComponent(clientId)}`, { method: 'DELETE' })
}
