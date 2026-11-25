import type { TokenCheck } from '@/integrations/issues/types'
import { createLogger } from '@/utils/log'
import { AI_PROVIDERS, type AiProviderId } from './providers'
import { AiServerRefusal } from './aiFetch'

const log = createLogger('ai-chat')

/**
 * Asks the service whether it takes the key, by listing its models: free, and
 * the same way the chat goes. `fetch` carries the key (aiFetch.ts). A refusal
 * (401/403) is the key's fault; any other answer says nothing about the key.
 */
export async function checkAiKey(
  provider: AiProviderId,
  fetch: typeof globalThis.fetch,
): Promise<TokenCheck> {
  let response: Response
  try {
    response = await fetch(AI_PROVIDERS[provider].checkUrl, { method: 'GET' })
  } catch (err) {
    // our server said no (the plan, signed out): nothing about the key
    if (!(err instanceof AiServerRefusal)) throw err
    log.warn(`key check for ${provider} refused by our server: ${err.status}`)
    return { ok: false, reason: 'unexpected' }
  }
  if (response.ok) return { ok: true }
  if (response.status === 401 || response.status === 403) return { ok: false, reason: 'rejected' }
  log.warn(`key check for ${provider} answered ${response.status}`)
  return { ok: false, reason: 'unexpected' }
}
