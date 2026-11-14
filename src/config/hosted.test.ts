// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  HOSTED_MCP_CLIENT_ID,
  HOSTED_MCP_DEVICE_CLIENT_ID,
  hostedConfig,
  mcpClientId,
  mcpDeviceClientId,
  posthogConfig,
  resourceFor,
} from './hosted'
import { buildEnvName } from '@/config/app'

const NAMES = ['LOGIN_URL', 'CLIENT_ID', 'API_URL'] as const

function set(values: Partial<Record<(typeof NAMES)[number], string>>) {
  for (const name of NAMES) {
    vi.stubEnv(buildEnvName(name), values[name] ?? '')
  }
}

describe('hosted config', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads all three addresses from the build', () => {
    set({
      LOGIN_URL: 'https://auth.example.com',
      CLIENT_ID: 'abc123',
      API_URL: 'https://api.example.com',
    })

    expect(hostedConfig()).toEqual({
      loginUrl: 'https://auth.example.com',
      clientId: 'abc123',
      apiUrl: 'https://api.example.com',
    })
  })

  it('trims what the build supplied', () => {
    set({
      LOGIN_URL: '  https://auth.example.com  ',
      CLIENT_ID: ' abc123 ',
      API_URL: ' https://api.example.com ',
    })

    expect(hostedConfig()?.loginUrl).toBe('https://auth.example.com')
    expect(hostedConfig()?.clientId).toBe('abc123')
  })

  /**
   * A build made without any of these — every release build, and anyone
   * running from source — signs in to the hosted service.
   */
  it('uses the hosted service when the build supplied nothing', () => {
    set({})
    expect(hostedConfig()).toEqual({
      loginUrl: 'https://auth.knorky.com/oidc',
      clientId: 'tx14xodgepblns8o77a25',
      apiUrl: 'https://api.knorky.com',
    })
  })

  /**
   * All or nothing. A half-configured build would fail somewhere later, and
   * much less clearly, than it fails here.
   */
  it('answers null when the build supplied only some of them', () => {
    for (const missing of NAMES) {
      const values = Object.fromEntries(
        NAMES.filter((n) => n !== missing).map((n) => [n, 'x']),
      ) as Partial<Record<(typeof NAMES)[number], string>>
      set(values)
      expect(hostedConfig(), `should be null without ${missing}`).toBeNull()
    }
  })
})

describe('resourceFor', () => {
  /**
   * The resource indicator and the address are two different kinds of thing
   * that hold the same string. Asking for both meant two fields that had to
   * match; deriving one from the other means they always do.
   */
  it('is the data server address', () => {
    expect(resourceFor('https://api.example.com')).toBe('https://api.example.com')
  })

  /**
   * An audience is compared as an exact string, so a trailing slash would be a
   * different audience and the token would be rejected — with an error that
   * says nothing about slashes.
   */
  it('strips trailing slashes and surrounding space', () => {
    expect(resourceFor('https://api.example.com/')).toBe('https://api.example.com')
    expect(resourceFor('  https://api.example.com///  ')).toBe('https://api.example.com')
  })

  it('leaves a path intact, since that is part of the identity', () => {
    expect(resourceFor('https://example.com/app/api')).toBe('https://example.com/app/api')
  })

  it('answers empty for an empty address', () => {
    expect(resourceFor('')).toBe('')
    expect(resourceFor('   ')).toBe('')
  })
})

describe('the AI assistant client ID', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads it from the build, trimmed', () => {
    vi.stubEnv(buildEnvName('MCP_CLIENT_ID'), ' mcp-app ')
    expect(mcpClientId()).toBe('mcp-app')
  })

  it('falls back to the hosted one when the build supplied none', () => {
    vi.stubEnv(buildEnvName('MCP_CLIENT_ID'), '')
    expect(mcpClientId()).toBe(HOSTED_MCP_CLIENT_ID)
  })

  it('reads the one without a browser from its own variable', () => {
    vi.stubEnv(buildEnvName('MCP_CLIENT_ID'), 'mcp-app')
    vi.stubEnv(buildEnvName('MCP_DEVICE_CLIENT_ID'), ' mcp-device ')
    expect(mcpDeviceClientId()).toBe('mcp-device')
    expect(mcpClientId()).toBe('mcp-app')
  })

  it('falls back to the hosted one without a browser, never to the other ID', () => {
    vi.stubEnv(buildEnvName('MCP_CLIENT_ID'), 'mcp-app')
    vi.stubEnv(buildEnvName('MCP_DEVICE_CLIENT_ID'), '')
    expect(mcpDeviceClientId()).toBe(HOSTED_MCP_DEVICE_CLIENT_ID)
  })
})

describe('where usage statistics and error reports go', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  function release(values: Record<string, string> = {}) {
    vi.stubEnv('DEV', false)
    set({})
    for (const [name, value] of Object.entries(values)) vi.stubEnv(buildEnvName(name), value)
  }

  it('sends a release of the hosted service to the hosted project, in the EU', () => {
    release()
    expect(posthogConfig()).toEqual({
      key: expect.stringMatching(/^phc_/),
      host: 'https://s.knorky.com',
      uiHost: 'https://eu.posthog.com',
    })
  })

  it('also for the web app, which names the hosted addresses itself', () => {
    release({
      LOGIN_URL: 'https://auth.knorky.com/oidc',
      CLIENT_ID: 'web-app',
      API_URL: 'https://api.knorky.com',
    })
    expect(posthogConfig()?.host).toBe('https://s.knorky.com')
  })

  it('sends nowhere from a build for another server, unless it names its own project', () => {
    const own = {
      LOGIN_URL: 'https://auth.example.com/oidc',
      CLIENT_ID: 'abc',
      API_URL: 'https://api.example.com',
    }
    release(own)
    expect(posthogConfig()).toBeNull()

    release({ ...own, POSTHOG_KEY: ' phc_own ', POSTHOG_HOST: 'https://us.i.posthog.com' })
    expect(posthogConfig()).toEqual({ key: 'phc_own', host: 'https://us.i.posthog.com' })
  })

  it('sends nowhere from a development build', () => {
    vi.stubEnv('DEV', true)
    set({})
    expect(posthogConfig()).toBeNull()
  })
})
