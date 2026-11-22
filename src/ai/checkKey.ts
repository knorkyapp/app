import type { TokenCheck } from '@/integrations/issues/types'
import { createLogger } from '@/utils/log'
import { AI_PROVIDERS, keyHeaders, type AiProviderId } from './providers'

const log = createLogger('ai-chat')

/**
 * Asks the service whether it takes `apiKey`, by listing its models: free, and
 * the same host the chat uses. A refusal (401/403) is the key's fault; any
 * other answer says nothing about the key.
 */
export async function checkAiKey(
  provider: AiProviderId,
  apiKey: string,
  fetch: typeof globalThis.fetch,
): Promise<TokenCheck> {
  const def = AI_PROVIDERS[provider]
  const response = await fetch(def.checkUrl, {
    method: 'GET',
    headers: keyHeaders(provider, apiKey.trim()),
  })
  if (response.ok) return { ok: true }
  if (response.status === 401 || response.status === 403) return { ok: false, reason: 'rejected' }
  log.warn(`key check for ${provider} answered ${response.status}`)
  return { ok: false, reason: 'unexpected' }
}
