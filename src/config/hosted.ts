import { buildEnvName } from '@/config/app'
/**
 * The hosted service's own addresses, baked in at build time.
 *
 * Most people never see any of this. They press Sign in, register in their
 * browser, and come back — the addresses below are what that button points at.
 * The fields in Settings exist only for someone running their own server.
 *
 * Supplied as build-time environment variables rather than constants so that a
 * development, staging and production build can differ without a code change,
 * and so that a self-hoster building from source can bake in their own and
 * never touch the advanced section at all:
 *
 *   VITE_KNORKY_LOGIN_URL=https://auth.example.com/oidc
 *   VITE_KNORKY_CLIENT_ID=abc123
 *   VITE_KNORKY_API_URL=https://api.example.com
 */

export interface HostedConfig {
  /**
   * The login server's issuer URL — for Logto, its `ENDPOINT` plus `/oidc`.
   * Used exactly like the "Login server" field in Settings.
   */
  loginUrl: string
  /** The Native application's id, from that Logto instance. */
  clientId: string
  /** Where the data server lives. Used by sync. */
  apiUrl: string
}

/**
 * The built-in configuration, or `null` when this build has none.
 *
 * `null` is the honest answer for a build made before the hosted service
 * exists, and for anyone building from source without setting the variables.
 * The alternative — shipping a plausible-looking default that points nowhere —
 * turns "Sign in" into a button that fails with a network error, which reads
 * as a broken app rather than an unconfigured one.
 */
export function hostedConfig(): HostedConfig | null {
  const loginUrl = read(buildEnvName('LOGIN_URL'))
  const clientId = read(buildEnvName('CLIENT_ID'))
  const apiUrl = read(buildEnvName('API_URL'))

  // All or nothing. A half-configured build would fail somewhere later and
  // less clearly than it fails here.
  if (!loginUrl || !clientId || !apiUrl) return null
  return { loginUrl, clientId, apiUrl }
}

/**
 * The OAuth resource indicator (RFC 8707) for a data server, which is simply
 * its address.
 *
 * These are two different kinds of thing that almost always hold the same
 * string: the address is where requests are *sent*, the resource indicator is
 * the *name* the token is issued for and is never fetched. Asking for both
 * separately meant two fields that had to match, and a support question every
 * time they did not. So the address is the name, and the Logto setup
 * instructions say to register exactly that.
 *
 * The trailing slash is stripped because an audience is compared as an exact
 * string: `https://api.example.com/` and `https://api.example.com` would be
 * two different audiences, and the token would be rejected.
 */
export function resourceFor(apiUrl: string): string {
  return apiUrl.trim().replace(/\/+$/, '')
}

function read(name: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[name]
  return typeof value === 'string' ? value.trim() : ''
}
