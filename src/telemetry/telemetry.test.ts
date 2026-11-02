import { describe, it, expect, vi } from 'vitest'
import type { CaptureResult, PostHogConfig } from 'posthog-js'
import { createTelemetry, type PostHogClient } from './telemetry'
import type { PosthogConfig } from '@/config/hosted'

const CONFIG = { key: 'phc_test', host: 'https://eu.i.posthog.com' }

/** A recording posthog-js: what was sent, and the config it was started with. */
function fakePostHog() {
  let config: Partial<PostHogConfig> = {}
  const ph = {
    init: vi.fn((_key: string, c: Partial<PostHogConfig>) => {
      config = c
    }),
    capture: vi.fn(),
    captureException: vi.fn(),
    register: vi.fn(),
    opt_in_capturing: vi.fn(),
    opt_out_capturing: vi.fn(),
  }
  const load = vi.fn(async () => ph as unknown as PostHogClient)
  /** Runs an event through the before_send filter, as posthog-js would. */
  const filter = (event: string, properties: Record<string, unknown> = {}) => {
    const fn = config.before_send as (e: CaptureResult) => CaptureResult | null
    return fn({ uuid: '1', event, properties })
  }
  return { ph, load, filter, config: () => config }
}

const settle = () => new Promise((resolve) => setTimeout(resolve))

function setup(config: PosthogConfig = CONFIG) {
  const fake = fakePostHog()
  const telemetry = createTelemetry({ config, load: fake.load })
  return { ...fake, telemetry }
}

describe('telemetry', () => {
  it('never loads PostHog while both switches are off', async () => {
    const { telemetry, load } = setup()
    telemetry.pageview('/')
    telemetry.reportError(new Error('early'), 'window')
    telemetry.setConsent({ usage: false, errors: false })
    telemetry.track('task_created')
    telemetry.reportError(new Error('later'), 'window')
    await settle()
    expect(load).not.toHaveBeenCalled()
  })

  it('sends usage once allowed: the app opening, the page by its name, and features', async () => {
    const { telemetry, ph } = setup()
    telemetry.pageview('/clients/[id]')
    telemetry.setConsent({ usage: true, errors: false })
    telemetry.track('timer_started', { alongside: false })
    await settle()
    expect(ph.capture.mock.calls).toEqual([
      ['app_opened', undefined],
      ['$pageview', { page: '/clients/[id]' }],
      ['timer_started', { alongside: false }],
    ])
    expect(ph.opt_in_capturing).toHaveBeenCalledWith({ captureEventName: false })
  })

  it('keeps errors from before the settings were read, and sends them only if allowed', async () => {
    const allowed = setup()
    const boom = new Error('boom')
    allowed.telemetry.reportError(boom, 'window')
    allowed.telemetry.setConsent({ usage: false, errors: true })
    await settle()
    expect(allowed.ph.captureException).toHaveBeenCalledWith(boom, { source: 'startup' })
    expect(allowed.ph.capture).not.toHaveBeenCalled()

    const refused = setup()
    refused.telemetry.reportError(boom, 'window')
    refused.telemetry.setConsent({ usage: true, errors: false })
    refused.telemetry.reportError(new Error('later'), 'vue')
    await settle()
    expect(refused.ph.captureException).not.toHaveBeenCalled()
  })

  it('stops when both are switched off again', async () => {
    const { telemetry, ph } = setup()
    telemetry.setConsent({ usage: true, errors: true })
    await settle()
    telemetry.setConsent({ usage: false, errors: false })
    telemetry.track('task_created')
    telemetry.reportError(new Error('x'), 'vue')
    await settle()
    expect(ph.opt_out_capturing).toHaveBeenCalled()
    expect(ph.capture).not.toHaveBeenCalledWith('task_created', undefined)
    expect(ph.captureException).not.toHaveBeenCalled()
  })

  it("sends through a proxy with PostHog's own app named, when the config has one", async () => {
    const proxied = setup({
      ...CONFIG,
      host: 'https://s.example.com',
      uiHost: 'https://eu.posthog.com',
    })
    proxied.telemetry.setConsent({ usage: true, errors: false })
    await settle()
    expect(proxied.config()).toMatchObject({
      api_host: 'https://s.example.com',
      ui_host: 'https://eu.posthog.com',
    })

    const direct = setup()
    direct.telemetry.setConsent({ usage: true, errors: false })
    await settle()
    expect(direct.config()).not.toHaveProperty('ui_host')
  })

  it('starts PostHog with nothing collected on its own and no outside scripts', async () => {
    const { telemetry, config } = setup()
    telemetry.setConsent({ usage: false, errors: true })
    await settle()
    expect(config()).toMatchObject({
      api_host: CONFIG.host,
      persistence: 'localStorage',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_exceptions: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
    })
  })

  it('lets through only what each switch allows, without page addresses', async () => {
    const { telemetry, filter } = setup()
    telemetry.setConsent({ usage: false, errors: true })
    await settle()
    expect(filter('$opt_in')).toBeNull()
    expect(filter('$set')).toBeNull()
    expect(filter('$pageview')).toBeNull()
    const sent = filter('$exception', {
      $current_url: 'https://app.example.com/clients/c-42',
      $pathname: '/clients/c-42',
      $referrer: 'https://app.example.com/tasks/t-7',
      source: 'vue',
    })
    expect(sent?.properties).toEqual({ source: 'vue' })

    telemetry.setConsent({ usage: true, errors: false })
    expect(filter('$exception')).toBeNull()
    expect(
      filter('$pageview', { page: '/', $initial_current_url: 'https://x/y' })?.properties,
    ).toEqual({ page: '/' })
  })

  it('sends at most twenty error reports a session', async () => {
    const { telemetry, ph } = setup()
    telemetry.setConsent({ usage: false, errors: true })
    for (let i = 0; i < 30; i++) telemetry.reportError(new Error(`e${i}`), 'promise')
    await settle()
    expect(ph.captureException).toHaveBeenCalledTimes(20)
  })

  it('is not offered, and sends nothing, on a build with nowhere to send', async () => {
    const load = vi.fn()
    const telemetry = createTelemetry({ config: null, load })
    expect(telemetry.offered).toBe(false)
    telemetry.setConsent({ usage: true, errors: true })
    telemetry.track('task_created')
    await settle()
    expect(load).not.toHaveBeenCalled()
  })

  it('only logs in a development build without a project', async () => {
    const load = vi.fn()
    const telemetry = createTelemetry({ config: null, load, dev: true })
    expect(telemetry.offered).toBe(true)
    telemetry.setConsent({ usage: true, errors: true })
    telemetry.track('task_created')
    await settle()
    expect(load).not.toHaveBeenCalled()
  })
})

describe('telemetry with the real posthog-js', () => {
  it('sends neither the page address nor the tab title, which names the running task', async () => {
    window.history.pushState({}, '', '/clients/c-42?task=t-7#/tasks/t-7')
    document.title = '● Secret task — App'
    const sent: CaptureResult[] = []
    const { default: real } = await import('posthog-js')
    const load = async () =>
      ({
        ...real,
        init: (key: string, config: Partial<PostHogConfig>) =>
          real.init(key, {
            ...config,
            opt_out_useragent_filter: true, // jsdom looks like a bot
            // after ours: record what would go out, and send nothing
            before_send: [
              config.before_send as (e: CaptureResult | null) => CaptureResult | null,
              (e: CaptureResult | null) => {
                if (e) sent.push(e)
                return null
              },
            ],
          }),
        register: real.register.bind(real),
        capture: real.capture.bind(real),
        captureException: real.captureException.bind(real),
        opt_in_capturing: real.opt_in_capturing.bind(real),
        opt_out_capturing: real.opt_out_capturing.bind(real),
      }) as unknown as PostHogClient
    const telemetry = createTelemetry({ config: CONFIG, load })

    telemetry.pageview('/clients/[id]')
    telemetry.setConsent({ usage: true, errors: true })
    await settle()
    telemetry.pageview('/tasks/[id]')
    telemetry.reportError(new Error('boom'), 'vue')
    await vi.waitFor(() => expect(sent.map((e) => e.event)).toContain('$exception'))

    expect(sent.map((e) => e.event)).toEqual(
      expect.arrayContaining(['app_opened', '$pageview', '$exception']),
    )
    const out = JSON.stringify(sent)
    expect(out).not.toContain('c-42')
    expect(out).not.toContain('t-7')
    expect(out).not.toContain('Secret task')
    expect(sent.find((e) => e.event === '$pageview')?.properties).toMatchObject({
      page: '/clients/[id]',
      platform: 'web',
      $geoip_disable: true,
    })
  })
})
