// Every request of the AI chat goes to our server, never to the AI service:
// the server passes it on with the user's key and hands back the service's
// answer (server/src/routes/integrations/ai.rs). This fetch is what the AI SDK
// sends with: it takes the request the SDK addressed to the service, sends it
// to `/integrations/ai/{provider}` instead, and unwraps the answer, so the SDK
// sees the service's own status and body.
import { accountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import { AI_PROVIDERS, type AiProviderId } from './providers'

/** One model answer with tools can take this long; the server waits as long. */
export const AI_REQUEST_TIMEOUT_MS = 125_000

/** What the server answers: the service's status, a few headers, its body. */
interface Forwarded {
  status: number
  headers?: Record<string, string>
  body: unknown
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body ?? null), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

/** A fetch for `provider` that goes through our server: with `apiKey` from
 *  this device's keychain, or with null for the key kept in the account. */
export function aiFetch(provider: AiProviderId, apiKey: string | null): typeof globalThis.fetch {
  const origin = new URL(AI_PROVIDERS[provider].checkUrl).origin
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    // the SDK only ever addresses the service; anything else is a mistake
    if (url.origin !== origin) throw new Error(`${url.origin} is not the ${provider} address`)
    const api = await accountApi()
    if (!api) return json({ error: 'signed out' }, 401)
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
    try {
      const answer = await api.send(
        `/integrations/ai/${provider}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(apiKey === null ? {} : { key: apiKey.trim() }),
            method: init?.method ?? 'GET',
            path: url.pathname + url.search,
            body,
          }),
          signal: init?.signal ?? undefined,
        },
        AI_REQUEST_TIMEOUT_MS,
      )
      const forwarded = JSON.parse(answer) as Forwarded
      return json(forwarded.body, forwarded.status, forwarded.headers)
    } catch (err) {
      // our server's own refusal (no AI chat on the plan, too many at once):
      // a status the SDK reports like the service's
      if (err instanceof ApiError && err.status) return json({ error: err.message }, err.status)
      throw err
    }
  }
}
