import { type Transport, tauriTransport } from '@/integrations/transport'
import type { TokenCheck } from '@/integrations/issues/types'
import { SEVDESK_API } from './api'

/**
 * Check a candidate token through the bookkeeping version: it needs a valid
 * token, and it answers the one thing this app needs to know, whether the
 * account takes tax rules (Update 2.0). Invoices written for 1.0 would need
 * tax types this app does not send.
 */
export async function verifySevdeskToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(`${SEVDESK_API.base}/Tools/bookkeepingSystemVersion`, {
      method: 'GET',
      headers: { ...SEVDESK_API.headers, Authorization: token, Accept: 'application/json' },
    })
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'rejected' }
    if (!response.ok) return { ok: false, reason: 'unexpected' }
    const body = (await response.json()) as { objects?: { version?: unknown } }
    return body.objects?.version === '1.0' ? { ok: false, reason: 'outdatedAccount' } : { ok: true }
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}
