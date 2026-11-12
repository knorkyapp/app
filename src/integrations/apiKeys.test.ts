// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { AccountApi } from './accountApi'
import { createApiKey, listApiKeys, revokeApiKey } from './apiKeys'

/** An account API that answers `answer` and records every request. */
function fakeApi(answer: string) {
  const sent: { path: string; init: RequestInit }[] = []
  const api: AccountApi = {
    async send(path, init) {
      sent.push({ path, init })
      return answer
    },
  }
  return { api, sent }
}

const row = {
  id: 'k1',
  name: 'Zapier',
  prefix: 'AbCdEfGh',
  created_at: '2026-10-27T08:00:00.000Z',
  expires_at: null,
  last_used_at: '2026-10-27T09:00:00.000Z',
  expired: false,
}

describe('API keys client', () => {
  it('lists the keys and the API address', async () => {
    const { api, sent } = fakeApi(
      JSON.stringify({ keys: [row], api_url: 'https://api.example.com/api/v1' }),
    )

    const list = await listApiKeys(api)

    expect(sent[0]).toEqual({ path: '/account/api-keys', init: { method: 'GET' } })
    expect(list).toEqual({
      apiUrl: 'https://api.example.com/api/v1',
      keys: [
        {
          id: 'k1',
          name: 'Zapier',
          prefix: 'AbCdEfGh',
          createdAt: '2026-10-27T08:00:00.000Z',
          expiresAt: null,
          lastUsedAt: '2026-10-27T09:00:00.000Z',
          expired: false,
        },
      ],
    })
  })

  it('reads a list without an address as none', async () => {
    const { api } = fakeApi(JSON.stringify({ keys: [] }))
    expect(await listApiKeys(api)).toEqual({ keys: [], apiUrl: null })
  })

  it('creates a key with its name and lifetime', async () => {
    const { api, sent } = fakeApi(JSON.stringify({ ...row, key: 'kny_secret' }))

    const created = await createApiKey(api, 'Zapier', 90)

    expect(sent[0].path).toBe('/account/api-keys')
    expect(sent[0].init.method).toBe('POST')
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ name: 'Zapier', expires_in_days: 90 })
    expect(created.key).toBe('kny_secret')
    expect(created.row.id).toBe('k1')
  })

  it('sends never as null', async () => {
    const { api, sent } = fakeApi(JSON.stringify({ ...row, key: 'kny_secret' }))
    await createApiKey(api, 'Forever', null)
    expect(JSON.parse(String(sent[0].init.body))).toEqual({
      name: 'Forever',
      expires_in_days: null,
    })
  })

  it('revokes a key by its id', async () => {
    const { api, sent } = fakeApi('')
    await revokeApiKey(api, 'k 1')
    expect(sent[0]).toEqual({ path: '/account/api-keys/k%201', init: { method: 'DELETE' } })
  })
})
