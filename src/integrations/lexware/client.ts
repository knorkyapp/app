import { getSecret } from '@/integrations/secrets'
import { type Transport, tauriTransport } from '@/integrations/transport'
import type { ConfigurationState, TokenCheck } from '@/integrations/issues/types'
import { providerRequest, type ApiConfig, type ApiDeps } from '@/integrations/invoicing/http'
import { readIssues } from './issues'

/** The current gateway. `api.lexoffice.io` was retired in December 2025. */
export const LEXWARE_BASE = 'https://api.lexware.io'
export const LEXWARE_ACCOUNT = 'lexware'
/** Where the key in the settings field comes from — beside the account it is
 *  stored under, so the two cannot describe different things. */
export const LEXWARE_TOKEN_URL = 'https://app.lexware.de/addons/public-api'
/** The web app, for permalinks. Not the API host. */
export const LEXWARE_APP_BASE = 'https://app.lexware.de'

/** 2 requests per second, documented. */
export const LEXWARE_API: ApiConfig = {
  name: 'Lexware',
  base: LEXWARE_BASE,
  account: LEXWARE_ACCOUNT,
  minGapMs: 500,
  authHeader: (key) => `Bearer ${key}`,
  readIssues,
}

export type LexwareDeps = ApiDeps

/** One authenticated Lexware call; see `providerRequest`. */
export function lexwareRequest(
  path: string,
  init: { method: string; body?: unknown; signal?: AbortSignal },
  deps: LexwareDeps = {},
): Promise<unknown> {
  return providerRequest(LEXWARE_API, path, init, deps)
}

/**
 * Check a key the user just typed. It takes the candidate directly, never the
 * stored one, because the point is to test a key before storing it.
 *
 * Any 2xx counts and the body is not parsed: the /v1/profile response shape is
 * not fully documented, and inventing a required field here would reject a
 * working key.
 */
export async function verifyToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(`${LEXWARE_BASE}/v1/profile`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: 'rejected' }
    }
    if (!response.ok) return { ok: false, reason: 'unexpected' }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}

/** Lexware has no second requirement beyond the key, so there is no 'noScope'. */
export async function lexwareConfiguration(deps: LexwareDeps = {}): Promise<ConfigurationState> {
  const getKey = deps.getKey ?? (() => getSecret(LEXWARE_ACCOUNT))
  return (await getKey()) ? 'ready' : 'noToken'
}
