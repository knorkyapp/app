import { parse } from '@/sync/apiClient'
import type { AccountApi } from './accountApi'

/**
 * The account's links for guests of its projects
 * (`/account/project-share-links`). Whoever has a link sees that project's
 * to-dos, adds new ones and ticks them done, without an account. A failure
 * is the `ApiError` the account API throws: 402 without the plan, 503 when
 * the server is not set up for links, 409 when the project has the most.
 */

/** The most links one project can have; the server refuses more. */
export const MAX_LINKS_PER_PROJECT = 20

/** The longest guest name the server takes. */
export const MAX_GUEST_NAME = 80

export interface ProjectShareLink {
  id: string
  projectId: string
  /** Who the link is for; written on every to-do the guest adds. */
  guestName: string
  /** null: the server can no longer open the token; make a new link. */
  url: string | null
  createdAt: string
  lastViewedAt: string | null
}

interface LinkRow {
  id: string
  project_id: string
  guest_name: string
  url: string | null
  created_at: string
  last_viewed_at: string | null
}

const PATH = '/account/project-share-links'

function fromRow(row: LinkRow): ProjectShareLink {
  return {
    id: row.id,
    projectId: row.project_id,
    guestName: row.guest_name,
    url: row.url,
    createdAt: row.created_at,
    lastViewedAt: row.last_viewed_at,
  }
}

export async function listProjectShareLinks(api: AccountApi): Promise<ProjectShareLink[]> {
  const answer = parse<{ links: LinkRow[] }>(await api.send(PATH, { method: 'GET' }))
  return answer.links.map(fromRow)
}

/**
 * A new link to the project for `guestName`. `fieldLabel` names the project's
 * task field for the guest's name, made with the first link that needs one.
 */
export async function createProjectShareLink(
  api: AccountApi,
  projectId: string,
  guestName: string,
  fieldLabel: string,
): Promise<ProjectShareLink> {
  const sent: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project_id: projectId,
      guest_name: guestName,
      field_label: fieldLabel,
    }),
  }
  return fromRow(parse<LinkRow>(await api.send(PATH, sent)))
}

export async function revokeProjectShareLink(api: AccountApi, id: string): Promise<void> {
  await api.send(`${PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
