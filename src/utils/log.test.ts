import { describe as suite, it, expect, vi, beforeEach, afterEach } from 'vitest'

const plugin = vi.hoisted(() => ({
  debug: vi.fn(() => Promise.resolve()),
  info: vi.fn(() => Promise.resolve()),
  warn: vi.fn(() => Promise.resolve()),
  error: vi.fn(() => Promise.resolve()),
}))
vi.mock('@tauri-apps/plugin-log', () => plugin)

import { createLogger, describe, __resetLogWriter } from './log'

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  __resetLogWriter()
  Object.values(plugin).forEach((f) => f.mockClear())
})
afterEach(() => {
  vi.restoreAllMocks()
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
})

suite('createLogger', () => {
  it('writes to the console at the same level, with the area in front', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = new Error('boom')
    const log = createLogger('sync')
    log.error('could not take over', failure)
    log.warn('slow')
    expect(err).toHaveBeenCalledWith('sync: could not take over', failure)
    expect(warn).toHaveBeenCalledWith('sync: slow')
  })

  it('writes debug messages while developing', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    createLogger('timer').debug('tick', 3)
    expect(debug).toHaveBeenCalledWith('timer: tick', 3)
  })

  it('leaves the log file alone in a browser', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createLogger('sync').error('x')
    await flush()
    expect(plugin.error).not.toHaveBeenCalled()
  })

  it('also writes to the desktop log file, at the same level, error and stack included', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = new Error('boom')
    createLogger('keymap').warn('could not read keymap.json', failure, { tries: 2 })
    await flush()
    expect(plugin.warn).toHaveBeenCalledTimes(1)
    const line = (plugin.warn.mock.calls[0] as unknown as [string])[0]
    expect(line.startsWith('keymap: could not read keymap.json Error: boom')).toBe(true)
    expect(line).toContain('{"tries":2}')
  })

  it('never throws when the log file cannot be written', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    vi.spyOn(console, 'error').mockImplementation(() => {})
    plugin.error.mockRejectedValueOnce(new Error('no permission') as never)
    expect(() => createLogger('sync').error('x')).not.toThrow()
    await flush()
    expect(plugin.error).toHaveBeenCalledTimes(1)
  })
})

suite('describe', () => {
  it('gives an error with its stack, a string as it is, anything else as JSON', () => {
    const e = new Error('boom')
    expect(describe(e)).toBe(e.stack)
    expect(describe('plain')).toBe('plain')
    expect(describe({ a: 1 })).toBe('{"a":1}')
    expect(describe(undefined)).toBe('undefined')
  })

  it('falls back to text for what JSON cannot hold', () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(describe(loop)).toBe('[object Object]')
    expect(describe(10n)).toBe('10')
  })
})
