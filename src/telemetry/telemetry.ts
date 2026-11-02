import type { CaptureResult, PostHog, Properties } from 'posthog-js'
import { APP_VERSION } from '@/config/version'
import { posthogConfig, type PosthogConfig } from '@/config/hosted'
import { isTauri } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('telemetry')

/**
 * Usage statistics and error reports, each sent only when the person switched
 * it on in Settings → General. Both start off.
 *
 * - Until the settings are read, nothing is sent: errors from that time wait
 *   in a short list, and go only if error reports turn out to be on.
 * - posthog-js is loaded the first time either switch is on, never before; a
 *   device with both off makes no request to PostHog at all.
 * - Events never carry names, texts or tracked times. Usage events say which
 *   page or feature, error reports what failed and where in the code. Page
 *   addresses are removed, since they hold the ids of clients and tasks.
 */
export interface Consent {
  usage: boolean
  errors: boolean
}

/** The part of posthog-js this uses; a test passes a fake. */
export type PostHogClient = Pick<
  PostHog,
  'init' | 'capture' | 'captureException' | 'register' | 'opt_in_capturing' | 'opt_out_capturing'
>

export interface TelemetryOptions {
  /** Where to send; null sends nowhere (a development build logs instead). */
  config: PosthogConfig | null
  /** Loads posthog-js; only called once a switch is on. */
  load?: () => Promise<PostHogClient>
  /** A development build without a project: log what would be sent. */
  dev?: boolean
}

/** Errors kept from before the settings were read. */
const EARLY_ERRORS_MAX = 5
/** Error reports one session sends at most, so a loop cannot flood the project. */
const ERRORS_PER_SESSION = 20

/**
 * The only event properties that leave the device. posthog-js adds many more
 * on its own, and some hold what must stay here: page addresses with the ids
 * of clients and tasks (`$current_url`, `$session_entry_url`,
 * `$prev_pageview_pathname`, …) and the tab's title, which on the web names
 * the running task. A list of what to keep cannot miss a new one.
 */
const KEPT_PROPERTIES = new Set([
  // this module's own
  'page',
  'alongside',
  'source',
  'app_version',
  'platform',
  // what PostHog needs to take the event and count it
  'token',
  'distinct_id',
  '$device_id',
  '$session_id',
  '$window_id',
  '$insert_id',
  '$time',
  '$process_person_profile',
  // asks PostHog not to look up where the device is from its IP address
  '$geoip_disable',
])
/** Kept by prefix: the error itself, the library, and the device's kind and screen. */
const KEPT_PREFIXES = [
  '$exception_',
  '$lib',
  '$browser',
  '$os',
  '$device_type',
  '$screen_',
  '$viewport_',
  '$timezone',
]

const kept = (key: string) =>
  KEPT_PROPERTIES.has(key) || KEPT_PREFIXES.some((prefix) => key.startsWith(prefix))

const loadPostHog = (): Promise<PostHogClient> => import('posthog-js').then((m) => m.default)

export function createTelemetry({ config, load = loadPostHog, dev = false }: TelemetryOptions) {
  let consent: Consent = { usage: false, errors: false }
  let decided = false
  let early: unknown[] = []
  let errorsSent = 0
  let lastPage: string | null = null
  let client: Promise<PostHogClient | null> | null = null
  let warned = false

  /** Whether Settings offers the two switches at all. */
  const offered = config !== null || dev

  /** The filter every event passes on its way out: consent, then no addresses. */
  function beforeSend(event: CaptureResult | null): CaptureResult | null {
    // `$set` writes person properties; nobody is identified, so none are kept.
    if (!event || event.event === '$set') return null
    const allowed = event.event === '$exception' ? consent.errors : consent.usage
    if (!allowed) return null
    // Without `$set` and `$set_once`: person properties, starting with the
    // first page's address.
    const properties: Properties = Object.fromEntries(
      Object.entries(event.properties).filter(([key]) => kept(key)),
    )
    return { uuid: event.uuid, event: event.event, timestamp: event.timestamp, properties }
  }

  async function start(): Promise<PostHogClient | null> {
    if (!config) return null
    try {
      const posthog = await load()
      posthog.init(config.key, {
        api_host: config.host,
        ...(config.uiHost ? { ui_host: config.uiHost } : {}),
        defaults: '2026-05-30',
        persistence: 'localStorage',
        person_profiles: 'identified_only',
        // Only what this module sends on purpose: nothing collected on its own.
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        capture_dead_clicks: false,
        rageclick: false,
        capture_heatmaps: false,
        capture_performance: false,
        capture_exceptions: false,
        disable_session_recording: true,
        enable_recording_console_log: false,
        disable_surveys: true,
        disable_conversations: true,
        disable_product_tours: true,
        disable_web_experiments: true,
        disable_scroll_properties: true,
        save_referrer: false,
        save_campaign_params: false,
        // No scripts from PostHog's servers, and no feature-flag requests.
        disable_external_dependency_loading: true,
        advanced_disable_flags: true,
        before_send: beforeSend,
      })
      posthog.register({
        app_version: APP_VERSION,
        platform: isTauri() ? 'desktop' : 'web',
        $geoip_disable: true,
      })
      return posthog
    } catch (e) {
      log.warn('could not start PostHog', (e as Error).name)
      return null
    }
  }

  /** The client, started on first use; null when there is nowhere to send. */
  function posthog(): Promise<PostHogClient | null> {
    client ??= start()
    return client
  }

  function send(event: string, properties?: Record<string, unknown>): void {
    if (!config) {
      log.debug('would send', event, properties ?? {})
      return
    }
    void posthog().then((ph) => ph?.capture(event, properties))
  }

  function sendError(error: unknown, source: string): void {
    if (errorsSent >= ERRORS_PER_SESSION) return
    errorsSent++
    if (!config) {
      log.debug('would report', source, error)
      return
    }
    void posthog().then((ph) => ph?.captureException(error, { source }))
  }

  return {
    offered,

    /** The switches' state: called once the settings are read, and on each change. */
    setConsent(next: Consent): void {
      if (!offered) return
      const first = !decided
      consent = { ...next }
      decided = true
      const on = consent.usage || consent.errors
      if (on) {
        // Opting in each time: an opt-out stored by an earlier session would
        // otherwise keep a fresh client silent.
        if (config) void posthog().then((ph) => ph?.opt_in_capturing({ captureEventName: false }))
        else if (!warned) {
          warned = true
          log.warn(
            'VITE_<SLUG>_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_<SLUG>_POSTHOG_KEY is configured',
          )
        }
      } else if (client) {
        void client.then((ph) => ph?.opt_out_capturing())
      }
      if (first) {
        const waiting = early
        early = []
        if (consent.errors) for (const e of waiting) sendError(e, 'startup')
        if (consent.usage) {
          send('app_opened')
          if (lastPage) send('$pageview', { page: lastPage })
        }
      }
    },

    /** A page was opened: its route's name, never its address. */
    pageview(page: string): void {
      lastPage = page
      if (decided && consent.usage) send('$pageview', { page })
    },

    /** A feature was used. Properties never hold names, texts or times. */
    track(event: string, properties?: Record<string, unknown>): void {
      if (decided && consent.usage) send(event, properties)
    },

    /** Something went wrong that nothing else handled. */
    reportError(error: unknown, source: string): void {
      if (!decided) {
        if (early.length < EARLY_ERRORS_MAX) early = [...early, error]
        return
      }
      if (consent.errors) sendError(error, source)
    },
  }
}

export type Telemetry = ReturnType<typeof createTelemetry>

/** The app's one instance. */
export const telemetry: Telemetry = createTelemetry({
  config: posthogConfig(),
  dev: import.meta.env.DEV,
})
