import { version } from '../../package.json'
import { feedbackUrl } from '@/config/hosted'
import { isTauri } from '@/storage'
import { type Transport, tauriTransport } from '@/integrations/transport'
import { createLogger } from '@/utils/log'

const log = createLogger('feedback')

/** Longest message the form accepts; the endpoint refuses longer ones too. */
export const FEEDBACK_MAX_LENGTH = 5000

/** Give up on a request after this long, so the dialog never waits forever. */
const TIMEOUT_MS = 15_000

/** Who sent it, when they chose to say. */
export interface FeedbackSender {
  email: string | null
  name: string | null
}

/** The JSON body posted to the endpoint. docs/feedback.md describes it. */
export interface FeedbackPayload {
  message: string
  /** null when sent anonymously or signed out */
  from: FeedbackSender | null
  app: { version: string; platform: 'web' | 'desktop'; locale: string }
}

/**
 * Why a send failed: no answer at all (offline, or a timeout), or an answer
 * that was not a success. The form words the two differently.
 */
export class FeedbackError extends Error {
  constructor(
    readonly reason: 'unreachable' | 'refused',
    message: string,
  ) {
    super(message)
    this.name = 'FeedbackError'
  }
}

export function buildFeedback(
  message: string,
  from: FeedbackSender | null,
  locale: string,
): FeedbackPayload {
  return {
    message: message.trim(),
    from,
    app: { version, platform: isTauri() ? 'desktop' : 'web', locale },
  }
}

/**
 * The browser's own fetch on the web; the endpoint answers CORS for the web
 * app's origin. The desktop sends from Rust (plugin-http), where CORS does not
 * apply, scoped to the endpoint in src-tauri/capabilities/default.json.
 */
function defaultTransport(): Transport {
  if (isTauri()) return tauriTransport
  return (url, init) => globalThis.fetch(url, init)
}

/** Post the feedback. Throws when it did not arrive, so the form keeps the text. */
export async function sendFeedback(
  payload: FeedbackPayload,
  transport: Transport = defaultTransport(),
): Promise<void> {
  let status: number
  try {
    const response = await transport(feedbackUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.ok) return
    status = response.status
  } catch (e) {
    log.warn('could not reach the feedback endpoint', (e as Error).name)
    throw new FeedbackError('unreachable', 'unreachable')
  }
  log.warn('the feedback endpoint refused the feedback', status)
  throw new FeedbackError('refused', `status ${status}`)
}
