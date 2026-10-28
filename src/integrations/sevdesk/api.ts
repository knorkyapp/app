import { APP_NAME } from '@/config/app'
import type { ApiConfig } from '@/integrations/invoicing/http'

export const SEVDESK_ACCOUNT = 'sevdesk'

/** sevDesk documents no request limit; a short gap keeps bursts polite. */
export const SEVDESK_API: ApiConfig = {
  name: 'sevDesk',
  base: 'https://my.sevdesk.de/api/v1',
  account: SEVDESK_ACCOUNT,
  minGapMs: 250,
  // the bare token, no scheme: sevDesk's own convention
  authHeader: (token) => token,
  readIssues,
  // sevDesk asks for a meaningful User-Agent, to help with support requests
  headers: { 'User-Agent': `${APP_NAME} invoice export` },
}

/** sevDesk's refusal: `{ error: { message } }`. */
export function readIssues(body: unknown): string[] {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message
  return typeof message === 'string' && message ? [message] : []
}
