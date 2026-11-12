// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { AccountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import { useApiKeys } from './useApiKeys'

const row = {
  id: 'k1',
  name: 'Zapier',
  prefix: 'AbCdEfGh',
  created_at: '2026-10-27T08:00:00.000Z',
  expires_at: null,
  last_used_at: null,
  expired: false,
}

/** An account API whose answers come from `answer`, by method and path. */
function account(answer: (method: string, path: string) => string) {
  const send = vi.fn(async (path: string, init: RequestInit) => answer(init.method ?? 'GET', path))
  const api: AccountApi = { send }
  return { client: async () => api, send }
}

const listed = (keys: unknown[]) =>
  JSON.stringify({ keys, api_url: 'https://api.example.test/api/v1' })

describe('useApiKeys', () => {
  it('loads the keys and the API address', async () => {
    const { client } = account(() => listed([row]))
    const keys = useApiKeys(client)

    await keys.load()

    expect(keys.state.value).toBe('ready')
    expect(keys.keys.value.map((k) => k.name)).toEqual(['Zapier'])
    expect(keys.apiUrl.value).toBe('https://api.example.test/api/v1')
  })

  it('a 402 means the plan has no API', async () => {
    const { client } = account(() => {
      throw new ApiError('refused', 'needs a paid plan', 402)
    })
    const keys = useApiKeys(client)

    await keys.load()

    expect(keys.state.value).toBe('paid-plan')
  })

  it('any other failure is the error state', async () => {
    const { client } = account(() => {
      throw new ApiError('retryable', 'offline')
    })
    const keys = useApiKeys(client)

    await keys.load()

    expect(keys.state.value).toBe('error')
  })

  it('signed out makes no call', async () => {
    const keys = useApiKeys(async () => null)

    await keys.load()

    expect(keys.state.value).toBe('signed-out')
  })

  it('creating shows the key once and reloads the list', async () => {
    let made = false
    const { client, send } = account((method) => {
      if (method === 'POST') {
        made = true
        return JSON.stringify({ ...row, key: 'kny_secret' })
      }
      return listed(made ? [row] : [])
    })
    const keys = useApiKeys(client)
    await keys.load()

    await keys.create('Zapier', 90)

    expect(keys.created.value).toBe('kny_secret')
    expect(keys.keys.value).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(3)
    keys.dismissCreated()
    expect(keys.created.value).toBeNull()
  })

  it('a failed create leaves no key to show and keeps the list', async () => {
    const { client } = account((method) => {
      if (method === 'POST') throw new ApiError('refused', 'too many', 409)
      return listed([row])
    })
    const keys = useApiKeys(client)
    await keys.load()

    await expect(keys.create('One more', 30)).rejects.toBeInstanceOf(ApiError)

    expect(keys.created.value).toBeNull()
    expect(keys.state.value).toBe('ready')
    expect(keys.busy.value).toBe(false)
  })

  it('revoking reloads the list', async () => {
    let revoked = false
    const { client } = account((method) => {
      if (method === 'DELETE') {
        revoked = true
        return ''
      }
      return listed(revoked ? [] : [row])
    })
    const keys = useApiKeys(client)
    await keys.load()

    await keys.revoke('k1')

    expect(keys.keys.value).toEqual([])
  })
})
