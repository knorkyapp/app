import { type Transport, tauriTransport } from '@/integrations/transport'
import type { TokenCheck } from '@/integrations/issues/types'
import { EASYBILL_API } from './api'

/** Check a candidate token with the smallest request there is. */
export async function verifyEasybillToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(`${EASYBILL_API.base}/customers?limit=1`, {
      method: 'GET',
      headers: { Authorization: EASYBILL_API.authHeader(token), Accept: 'application/json' },
    })
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'rejected' }
    if (!response.ok) return { ok: false, reason: 'unexpected' }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}
