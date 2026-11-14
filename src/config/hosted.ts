import { buildEnvName } from '@/config/app'
import type { Locale } from '@/i18n'
/**
 * The hosted service's own addresses, built into the app.
 *
 * Most people never see any of this. They press Sign in, register in their
 * browser, and come back — the addresses below are what that button points at.
 * The fields in Settings exist only for someone running their own server.
 *
 * A build can replace all three with build-time environment variables, so a
 * development or staging build, or a self-hoster building from source, points
 * elsewhere without a code change:
 *
 *   VITE_KNORKY_LOGIN_URL=https://auth.example.com/oidc
 *   VITE_KNORKY_CLIENT_ID=abc123
 *   VITE_KNORKY_API_URL=https://api.example.com
 *
 * Separately, and on its own, `VITE_KNORKY_MCP_CLIENT_ID` sets the client ID
 * shown for connecting an AI assistant (`mcpClientId`).
 */

/**
 * The hosted service. Fixed for good, whatever the app is called: the login
 * address issues every token, and the API address is the resource every token
 * is for. One Logto application serves the desktop and the web app; it lists
 * both of their return addresses.
 */
const HOSTED: HostedConfig = {
  loginUrl: 'https://auth.knorky.com/oidc',
  clientId: 'tx14xodgepblns8o77a25',
  apiUrl: 'https://api.knorky.com',
}

export interface HostedConfig {
  /**
   * The login server's issuer URL — for Logto, its `ENDPOINT` plus `/oidc`.
   * Used exactly like the "Login server" field in Settings.
   */
  loginUrl: string
  /** The application's id, from that Logto instance. */
  clientId: string
  /** Where the data server lives. Used by sync. */
  apiUrl: string
}

/**
 * The service this build signs in to: the build's own when it set the
 * variables, otherwise the hosted service. `null` for a build that set only
 * some of them.
 */
export function hostedConfig(): HostedConfig | null {
  const loginUrl = read(buildEnvName('LOGIN_URL'))
  const clientId = read(buildEnvName('CLIENT_ID'))
  const apiUrl = read(buildEnvName('API_URL'))

  if (!loginUrl && !clientId && !apiUrl) return HOSTED
  // All or nothing. A half-configured build would fail somewhere later and
  // less clearly than it fails here.
  if (!loginUrl || !clientId || !apiUrl) return null
  return { loginUrl, clientId, apiUrl }
}

/**
 * The hosted Logto application AI assistants (Claude's custom connector) sign
 * in with. Empty until that application exists in production: the owner fills
 * its id in here after creating it. While empty, Settings → Account → AI assistants shows no
 * "Connect an AI assistant" block on hosted builds.
 */
export const HOSTED_MCP_CLIENT_ID = 'zk1dhz74qjnvy3ff7c6ly'

/**
 * The client ID an AI assistant uses to sign in to the MCP server: the build's
 * own (`VITE_<SLUG>_MCP_CLIENT_ID`), otherwise the hosted one. Not a secret:
 * the application is public and uses PKCE.
 */
export function mcpClientId(): string {
  return read(buildEnvName('MCP_CLIENT_ID')) || HOSTED_MCP_CLIENT_ID
}

/**
 * The hosted Logto application for MCP clients without a browser (a bot on a
 * server): it signs in with the device flow, where the user confirms a short
 * code on any device. Logto allows the device flow only on an application of
 * its own, so this is a second ID. Empty hides it in Settings → Account → AI assistants.
 */
export const HOSTED_MCP_DEVICE_CLIENT_ID = '6cw6v344eqddc2s80kzwp'

/**
 * The client ID for signing in to the MCP server without a browser: the
 * build's own (`VITE_<SLUG>_MCP_DEVICE_CLIENT_ID`), otherwise the hosted one.
 * Not a secret: the application is public.
 */
export function mcpDeviceClientId(): string {
  return read(buildEnvName('MCP_DEVICE_CLIENT_ID')) || HOSTED_MCP_DEVICE_CLIENT_ID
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

/**
 * Where the desktop downloads a font that is not built in, the first time
 * someone picks it (src/styles/fontLoader.ts). The hosted web app serves the
 * same files to itself from `/fonts/` (the `downloadable-fonts` plugin in
 * vite.config.ts). The desktop's http permission lists this address.
 */
export const FONTS_URL = 'https://app.knorky.com/fonts'

/** The website's feedback endpoint, see docs/feedback.md. */
const FEEDBACK_URL = 'https://knorky.com/api/feedback'

/**
 * Where the feedback form posts to: the website, not the data server, so it
 * works signed out and for self-hosters too. A build can point it elsewhere
 * with `VITE_KNORKY_FEEDBACK_URL`.
 */
export function feedbackUrl(): string {
  return read(buildEnvName('FEEDBACK_URL')) || FEEDBACK_URL
}

/**
 * The hosted PostHog project, in the EU, reached through our own address
 * (a reverse proxy to PostHog), which blockers of PostHog's own let through.
 * A project token is public: it can only send events, never read them, and
 * every page that sends carries it.
 */
const HOSTED_POSTHOG: PosthogConfig = {
  key: 'phc_CKJgJiC4iN7DtKarVKpMqMMjNw8L2xa7PA5M8RwUDZEb',
  host: 'https://s.knorky.com',
  uiHost: 'https://eu.posthog.com',
}

export interface PosthogConfig {
  /** The project token, `phc_…`. */
  key: string
  /** Where events go: PostHog's ingestion address for the project's region, or a proxy to it. */
  host: string
  /** PostHog's own app, when `host` is a proxy: its links and toolbar point there. */
  uiHost?: string
}

/**
 * Where usage statistics and error reports go, once the person switches them
 * on (Settings → General): the build's own PostHog project
 * (`VITE_<SLUG>_POSTHOG_KEY`, and `VITE_<SLUG>_POSTHOG_HOST` outside the EU),
 * otherwise the hosted one. `null` sends nowhere: a development build, or a
 * build for someone's own server, never sends to the hosted project.
 */
export function posthogConfig(): PosthogConfig | null {
  const key = read(buildEnvName('POSTHOG_KEY'))
  if (key) return { key, host: read(buildEnvName('POSTHOG_HOST')) || HOSTED_POSTHOG.host }
  if (import.meta.env.DEV) return null
  return hostedConfig()?.apiUrl === HOSTED.apiUrl ? HOSTED_POSTHOG : null
}

export interface LegalPages {
  privacy: string
  terms: string
  imprint: string
}

/** The hosted service's legal pages. The legal notice exists only in German. */
const LEGAL_PAGES: Record<Locale, LegalPages> = {
  de: {
    privacy: 'https://knorky.com/datenschutz/',
    terms: 'https://knorky.com/agb/',
    imprint: 'https://knorky.com/impressum/',
  },
  en: {
    privacy: 'https://knorky.com/privacy/',
    terms: 'https://knorky.com/terms/',
    imprint: 'https://knorky.com/impressum/',
  },
}

/**
 * The legal pages for the person's language. `null` for a build for another
 * server: the hosted service's terms do not cover what someone else runs.
 */
export function legalPages(locale: Locale): LegalPages | null {
  return hostedConfig()?.apiUrl === HOSTED.apiUrl ? LEGAL_PAGES[locale] : null
}

/** The hosted service's website. */
const HOMEPAGE = 'https://knorky.com/'

/**
 * The website a page's logo links to. `null` for a build for another server:
 * its share pages are not the hosted service's.
 */
export function homepage(): string | null {
  return hostedConfig()?.apiUrl === HOSTED.apiUrl ? HOMEPAGE : null
}

function read(name: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[name]
  return typeof value === 'string' ? value.trim() : ''
}
