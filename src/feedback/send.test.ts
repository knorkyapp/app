import { describe, it, expect, vi, afterEach } from 'vitest'
import { version } from '../../package.json'
import type { Transport, TransportRequest } from '@/integrations/transport'
import { buildFeedback, sendFeedback } from './send'

function pretendDesktop(on: boolean): void {
  const w = window as unknown as Record<string, unknown>
  if (on) w.__TAURI_INTERNALS__ = {}
  else delete w.__TAURI_INTERNALS__
}

function answering(status: number, calls: [string, TransportRequest][] = []): Transport {
  return async (url, init) => {
    calls.push([url, init])
    return { status, ok: status < 300, headers: { get: () => null }, json: async () => ({}) }
  }
}

describe('buildFeedback', () => {
  afterEach(() => pretendDesktop(false))

  it('sends the trimmed message, the sender, and which app wrote it', () => {
    const from = { email: 'ada@example.com', name: 'Ada' }
    expect(buildFeedback('  Great app \n', from, 'de')).toEqual({
      message: 'Great app',
      from,
      app: { version, platform: 'web', locale: 'de' },
    })
  })

  it('names nobody when sent anonymously', () => {
    expect(buildFeedback('hi', null, 'en').from).toBeNull()
  })

  it('says it came from the desktop app there', () => {
    pretendDesktop(true)
    expect(buildFeedback('hi', null, 'en').app.platform).toBe('desktop')
  })
})

describe('sendFeedback', () => {
  it('posts the payload as JSON to the endpoint', async () => {
    const calls: [string, TransportRequest][] = []
    const payload = buildFeedback('hi', null, 'en')

    await sendFeedback(payload, answering(204, calls))

    expect(calls).toHaveLength(1)
    const [url, init] = calls[0]
    expect(url).toBe('https://knorky.com/api/feedback')
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body ?? '')).toEqual(payload)
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('fails when the endpoint refuses it, so the form keeps the text', async () => {
    await expect(sendFeedback(buildFeedback('hi', null, 'en'), answering(404))).rejects.toThrow(
      expect.objectContaining({ reason: 'refused', message: 'status 404' }),
    )
  })

  it('fails when the endpoint cannot be reached', async () => {
    const offline: Transport = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(sendFeedback(buildFeedback('hi', null, 'en'), offline)).rejects.toThrow(
      expect.objectContaining({ reason: 'unreachable' }),
    )
  })
})
