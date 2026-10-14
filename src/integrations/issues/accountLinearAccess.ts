import type { TransportResponse } from '@/integrations/transport'
import { accountKeys, type AccountClient } from '@/integrations/accountKeys'
import { accountApi } from '@/integrations/accountApi'
import type { LinearAccess } from './linearAccess'
import type { TokenCheck } from './types'

/** Linear's answer, as the server wraps it. */
interface Wrapped {
  status: number
  rateLimitReset: string | null
  body: unknown
}

/** The header the provider reads the end of a rate-limit window from. */
const RATE_LIMIT_RESET = 'x-ratelimit-requests-reset'

/**
 * Linear through our server, with the key kept in the account: the web app's
 * only way, the desktop's when the key is not on this device. The key is
 * stored there, sealed, and never comes back. `client` is null while signed
 * out.
 */
export function accountLinearAccess(client: AccountClient = accountApi): LinearAccess & {
  available(): Promise<boolean>
  saveKey(key: string): Promise<TokenCheck>
  deleteKey(): Promise<void>
} {
  const keys = accountKeys('linear', client)
  return {
    hasKey: keys.hasKey,
    available: keys.available,
    saveKey: keys.saveKey,
    deleteKey: keys.deleteKey,
    async send(body, signal) {
      return unwrap(await keys.forward<Wrapped>('graphql', body, signal))
    },
  }
}

/** Our server's answer, read as Linear's own. */
function unwrap(answer: Wrapped): TransportResponse {
  return {
    status: answer.status,
    ok: answer.status >= 200 && answer.status < 300,
    headers: {
      get: (name) => (name.toLowerCase() === RATE_LIMIT_RESET ? answer.rateLimitReset : null),
    },
    json: async () => answer.body,
  }
}
