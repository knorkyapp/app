// The fetch the AI chat sends with: plugin-http, so the request leaves from
// Rust and the services' CORS rules never apply. As in
// src/integrations/transport.ts, no redirect is followed: the http scope is
// checked against the first URL only, and a redirect would carry the key on.
export const aiFetch: typeof globalThis.fetch = async (input, init) => {
  const { fetch: httpFetch } = await import('@tauri-apps/plugin-http')
  return httpFetch(input, { ...init, maxRedirections: 0 })
}
