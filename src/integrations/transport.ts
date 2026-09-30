/**
 * The slice of fetch the issue providers use, so tests pass a fake instead of
 * mocking globals. Shared by Linear and GitHub: both talk to a third party with
 * a bearer credential attached, and the redirect rule below must hold for both.
 */
export interface TransportRequest {
  method: string
  headers: Record<string, string>
  /** absent on GET — a GET with a body is not a request either API accepts */
  body?: string
  signal?: AbortSignal
}

export interface TransportResponse {
  status: number
  ok: boolean
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
}

export type Transport = (url: string, init: TransportRequest) => Promise<TransportResponse>

/** Default transport: plugin-http, so the request leaves from Rust and CORS never applies. */
export async function tauriTransport(...args: Parameters<Transport>): ReturnType<Transport> {
  const { fetch: httpFetch } = await import('@tauri-apps/plugin-http')
  const [url, init] = args
  // The Tauri http capability scopes to the two API hosts but only checks that
  // against the *initial* URL — a redirect response would carry the
  // Authorization header to wherever it points, past the scope. Following none
  // closes that off entirely rather than trusting either API never redirects.
  return httpFetch(url, { ...init, maxRedirections: 0 }) as unknown as ReturnType<Transport>
}
