// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { AccountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import { accountGithubAccess, eitherGithubAccess, type GithubAccess } from './githubAccess'
import { createGithubProviderOver } from './githubProvider'
import { IssueApiError } from './types'

/** Our server, answering `/integrations/github/rest` with `answer`. */
function server(answer: (path: string) => unknown) {
  const paths: string[] = []
  const api: AccountApi = {
    async send(path, init) {
      if (path !== '/integrations/github/rest') throw new ApiError('refused', 'no route', 404)
      const { path: forwarded } = JSON.parse(String(init.body)) as { path: string }
      paths.push(forwarded)
      return JSON.stringify(answer(forwarded))
    },
  }
  return { client: async () => api, paths }
}

describe('accountGithubAccess', () => {
  it("reads GitHub's answer and headers as the server wraps them", async () => {
    const api = server(() => ({
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' },
      body: { message: 'rate limited' },
    }))

    const response = await accountGithubAccess(api.client).get('/user')

    expect(response.status).toBe(403)
    expect(response.ok).toBe(false)
    expect(response.headers.get('X-RateLimit-Remaining')).toBe('0')
    expect(await response.json()).toEqual({ message: 'rate limited' })
  })

  it('asks GitHub through the server for an issue', async () => {
    const api = server(() => ({
      status: 200,
      headers: {},
      body: {
        number: 7,
        title: 'Login',
        html_url: 'https://github.com/acme/web/issues/7',
        state: 'open',
      },
    }))

    const issue = await createGithubProviderOver(accountGithubAccess(api.client)).get('acme/web#7')

    expect(issue?.title).toBe('Login')
    expect(api.paths).toEqual(['/repos/acme/web/issues/7'])
  })

  it('says no token is stored as an auth problem, for the panel to offer settings', async () => {
    const api: AccountApi = {
      send: async () => {
        throw new ApiError('refused', 'no GitHub key is stored', 404)
      },
    }
    const err = await accountGithubAccess(async () => api)
      .get('/user')
      .catch((e) => e)
    expect(err).toBeInstanceOf(IssueApiError)
    expect(err.kind).toBe('auth')
  })
})

describe('eitherGithubAccess', () => {
  const fake = (has: boolean, name: string): GithubAccess => ({
    hasKey: async () => has,
    get: async () => ({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => name,
    }),
  })

  it("uses this device's token when it has one, the account's otherwise", async () => {
    expect(
      await (
        await eitherGithubAccess(fake(true, 'device'), fake(true, 'account')).get('/user')
      ).json(),
    ).toBe('device')
    expect(
      await (
        await eitherGithubAccess(fake(false, 'device'), fake(true, 'account')).get('/user')
      ).json(),
    ).toBe('account')
    expect(await eitherGithubAccess(fake(false, 'd'), fake(false, 'a')).hasKey()).toBe(false)
  })
})
