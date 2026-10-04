import { AuthError } from './errors'

/** A signed-in account, as it is stored. Holds the refresh token. */
export interface Session {
  endpoint: string
  clientId: string
  subject: string
  email: string | null
  name: string | null
  refreshToken: string
  resource: string | null
  apiUrl: string | null
}

/** Who is signed in, as the UI sees it. Carries no token. */
export interface SessionView {
  endpoint: string
  subject: string
  email: string | null
  name: string | null
}

export const viewOf = (s: Session): SessionView => ({
  endpoint: s.endpoint,
  subject: s.subject,
  email: s.email,
  name: s.name,
})

/** Where the session is kept; the platform decides. */
export interface SessionStore {
  load(): Promise<Session | null>
  save(session: Session): Promise<void>
  clear(): Promise<void>
}

/** The API this session syncs with, and the resource its tokens are for. */
export function syncTarget(session: Session): { apiUrl: string; resource: string } {
  if (!session.apiUrl || !session.resource) {
    throw new AuthError('not-configured', 'sign in again to enable sync')
  }
  return { apiUrl: session.apiUrl, resource: session.resource }
}
