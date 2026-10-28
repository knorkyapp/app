import type { ApiConfig } from '@/integrations/invoicing/http'

export const EASYBILL_ACCOUNT = 'easybill'

/**
 * easybill allows 10 requests a minute on PLUS (60 on BUSINESS): one every
 * six seconds keeps every plan under its limit.
 */
export const EASYBILL_API: ApiConfig = {
  name: 'easybill',
  base: 'https://api.easybill.de/rest/v1',
  account: EASYBILL_ACCOUNT,
  minGapMs: 6000,
  authHeader: (token) => `Bearer ${token}`,
  readIssues,
}

/** easybill's refusal: `{ code, message, arguments? }`. */
export function readIssues(body: unknown): string[] {
  const message = (body as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? [message] : []
}
