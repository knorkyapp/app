import { APICallError } from 'ai'

/** The i18n key that says what went wrong with a chat turn, in the user's words. */
export function chatErrorKey(err: unknown): string | null {
  if (err instanceof DOMException && err.name === 'AbortError') return null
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
