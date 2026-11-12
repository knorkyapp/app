// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))
vi.mock('@/storage', () => ({ isTauri: () => true }))

import { accountApi } from './accountApi'
import { ApiError } from '@/sync/apiClient'

/** The desktop: the request goes through Rust, which holds the sign-in. */
describe('accountApi on the desktop', () => {
  beforeEach(() => {
    invoke.mockReset()
  })

  it('is null while signed out', async () => {
    invoke.mockResolvedValue(null)
    expect(await accountApi()).toBeNull()
    expect(invoke).toHaveBeenCalledWith('auth_status')
  })

  it('sends the request through the sign-in Rust holds', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'auth_status' ? { subject: 'u' } : '{"name":"Ada"}',
    )
    const api = await accountApi()

    const body = await api!.send('/integrations/linear/key', {
      method: 'PUT',
      body: '{"key":"k"}',
    })

    expect(body).toBe('{"name":"Ada"}')
    expect(invoke).toHaveBeenLastCalledWith('sync_integrations', {
      method: 'PUT',
      path: '/integrations/linear/key',
      body: '{"key":"k"}',
    })
  })

  it("reads Rust's failure as the web app's own ApiError", async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'auth_status') return { subject: 'u' }
      throw { kind: 'refused', status: 404, message: 'no Linear key is stored' }
    })
    const api = await accountApi()

    const err = await api!.send('/integrations/linear', { method: 'GET' }).catch((e) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ kind: 'refused', status: 404 })
  })

  it('stops waiting once the caller aborts', async () => {
    let answer: (body: string) => void = () => {}
    invoke.mockImplementation((command: string) =>
      command === 'auth_status'
        ? Promise.resolve({ subject: 'u' })
        : new Promise((resolve) => (answer = resolve)),
    )
    const api = await accountApi()
    const controller = new AbortController()

    const sent = api!.send('/integrations/github/rest', {
      method: 'POST',
      signal: controller.signal,
    })
    controller.abort()

    const err = (await sent.catch((e: unknown) => e)) as Error
    expect(err.name).toBe('AbortError')
    answer('{}') // Rust answers late; nobody is listening any more
  })
})
