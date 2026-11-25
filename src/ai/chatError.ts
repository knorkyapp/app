import { APICallError } from 'ai'
import { AiServerRefusal } from './aiFetch'

/** The i18n key that says what went wrong with a chat turn, in the user's words. */
export function chatErrorKey(err: unknown): string | null {
  if (err instanceof DOMException && err.name === 'AbortError') return null
  if (err instanceof AiServerRefusal) {
    // our server's answer, not the service's (server/src/routes/integrations/ai.rs)
    if (err.status === 401) return 'aiChat.errors.signedOut'
    if (err.status === 403) return 'aiChat.errors.plan'
    if (err.status === 404) return 'aiChat.errors.noKey'
    if (err.status === 429) return 'aiChat.errors.busy'
    return 'aiChat.errors.unknown'
  }
  if (APICallError.isInstance(err)) {
    const status = err.statusCode
    if (status === 401 || status === 403) return 'aiChat.errors.key'
    if (status === 404) return 'aiChat.errors.model'
    if (status === 429) return 'aiChat.errors.rateLimit'
    if (status !== undefined && status >= 500) return 'aiChat.errors.service'
    return 'aiChat.errors.unknown'
  }
  if (err instanceof TypeError) return 'aiChat.errors.network'
  return 'aiChat.errors.unknown'
}
