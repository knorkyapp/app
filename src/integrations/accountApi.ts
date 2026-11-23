import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/storage'
import { ApiError, type ApiErrorKind } from '@/sync/apiClient'

/**
 * Our server's `/integrations/*`, as the signed-in app reaches them: the
 * Linear and GitHub tokens a user keeps in their account. The web app calls
 * the server itself; the desktop asks Rust, which holds the sign-in. Either
 * way a failure is an `ApiError`, sorted the same.
 */
export interface AccountApi {
  /** The answer's body; throws an `ApiError`. `timeoutMs` for a slow route
   *  (the AI chat's); the desktop keeps its own limit. */
  send(path: string, init: RequestInit, timeoutMs?: number): Promise<string>
}

/** The account's API while signed in; null while signed out. */
export async function accountApi(): Promise<AccountApi | null> {
  return isTauri() ? desktopAccountApi() : webAccountApi()
}

async function webAccountApi(): Promise<AccountApi | null> {
  // loaded on first use: the desktop never needs the web runtime
  const [{ currentSyncSession, webRuntime }, { ApiClient }] = await Promise.all([
    import('@/sync/web/webRuntime'),
    import('@/sync/apiClient'),
  ])
  const [rt, session] = await Promise.all([webRuntime(), currentSyncSession()])
  return rt && session ? new ApiClient({ base: session.apiUrl, tokens: rt.tokens }) : null
}

/** How `sync_integrations` reports a failure (`src-tauri/src/sync/commands.rs`). */
interface DesktopFailure {
  kind: ApiErrorKind
  status: number | null
  message: string
}

async function desktopAccountApi(): Promise<AccountApi | null> {
  if (!(await invoke<unknown>('auth_status'))) return null
  return {
    send(path, init) {
      const body = typeof init.body === 'string' ? init.body : null
      const sent = invoke<string>('sync_integrations', {
        method: init.method ?? 'GET',
        path,
        body,
      }).catch((err: unknown) => {
        throw asApiError(err)
      })
      return abortable(sent, init.signal ?? undefined)
    },
  }
}

function asApiError(err: unknown): ApiError {
  const failure = err as Partial<DesktopFailure> | null
  if (failure && typeof failure === 'object' && typeof failure.kind === 'string') {
    return new ApiError(failure.kind, failure.message ?? '', failure.status ?? undefined)
  }
  return new ApiError('retryable', String(err))
}

/** A Rust command cannot be cancelled; the caller stops waiting for it. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
