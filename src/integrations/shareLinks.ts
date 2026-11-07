import { parse } from '@/sync/apiClient'
import type { AccountApi } from './accountApi'

/**
 * The account's links for its clients (`/account/share-links`): whoever has a
 * link sees that client's read-only page, with the sections the link shows. A
 * client can have up to `MAX_LINKS_PER_CLIENT`. A failure is the `ApiError`
 * the account API throws; a 402 means the plan has no share links, a 503 that
 * the server is not set up for them, a 409 that the client has the most links.
 */

/** The most links one client can have; the server refuses more. */
export const MAX_LINKS_PER_CLIENT = 10

/** The longest label the server takes. */
export const MAX_LABEL = 80

/** A part of the page a link can show. */
export type ShareSection = 'working' | 'month' | 'goals'

export const SHARE_SECTIONS: readonly ShareSection[] = ['working', 'month', 'goals']

export interface ShareChoices {
  /** What the owner calls the link; never on the page. */
  label: string
  /** At least one. */
  sections: ShareSection[]
  /** Amounts in the month section. */
  showAmounts: boolean
  /** The earliest month the page shows, YYYY-MM. */
  startMonth: string
  /** The IANA zone the page counts months in. */
  timezone: string
}

export interface ShareLink extends ShareChoices {
  id: string
  clientId: string
  /** null: the server can no longer open the token; make a new link. */
  url: string | null
  createdAt: string
  lastViewedAt: string | null
}

interface LinkRow {
  id: string
  client_id: string
  label: string
  url: string | null
  sections: string[]
  show_amounts: boolean
  start_month: string
  timezone: string
  created_at: string
  last_viewed_at: string | null
}

const PATH = '/account/share-links'

function isSection(name: string): name is ShareSection {
  return (SHARE_SECTIONS as readonly string[]).includes(name)
}

function fromRow(row: LinkRow): ShareLink {
  return {
    id: row.id,
    clientId: row.client_id,
    label: row.label,
    url: row.url,
    sections: row.sections.filter(isSection),
    showAmounts: row.show_amounts,
    startMonth: row.start_month,
    timezone: row.timezone,
    createdAt: row.created_at,
    lastViewedAt: row.last_viewed_at,
  }
}

function body(choices: ShareChoices): Record<string, unknown> {
  return {
    label: choices.label,
    sections: choices.sections,
    show_amounts: choices.showAmounts,
    start_month: choices.startMonth,
    timezone: choices.timezone,
  }
}

function json(method: string, payload: Record<string, unknown>): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
}

export async function listShareLinks(api: AccountApi): Promise<ShareLink[]> {
  const answer = parse<{ links: LinkRow[] }>(await api.send(PATH, { method: 'GET' }))
  return answer.links.map(fromRow)
}

/** A new link to the client, with a new address. */
export async function createShareLink(
  api: AccountApi,
  clientId: string,
  choices: ShareChoices,
): Promise<ShareLink> {
  const sent = json('POST', { client_id: clientId, ...body(choices) })
  return fromRow(parse<LinkRow>(await api.send(PATH, sent)))
}

/** Changes a link's choices; its address stays, so a link already sent keeps working. */
export async function updateShareLink(
  api: AccountApi,
  id: string,
  choices: ShareChoices,
): Promise<ShareLink> {
  const sent = json('PUT', body(choices))
  return fromRow(parse<LinkRow>(await api.send(`${PATH}/${encodeURIComponent(id)}`, sent)))
}

export async function revokeShareLink(api: AccountApi, id: string): Promise<void> {
  await api.send(`${PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
