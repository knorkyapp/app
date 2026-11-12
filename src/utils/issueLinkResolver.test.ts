// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { IssueApiError, type IssueDetail, type IssueProvider } from '@/integrations/issues/types'
import { createIssueLinkResolver } from './issueLinkResolver'
import type { PlannedLink } from './superProductivityImport'

const detail = (identifier: string, url: string): IssueDetail => ({
  source: 'linear',
  externalId: 'uuid-1',
  identifier,
  title: 'An issue',
  url,
  stateName: 'Todo',
  status: null,
  kind: 'issue',
  description: null,
  assigneeName: null,
  teamName: null,
  priorityLabel: null,
  labels: [],
  updatedAt: null,
})

function stubProvider(overrides: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id: 'linear',
    configuration: async () => 'ready',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    ...overrides,
  } as IssueProvider
}

const link = (externalId = 'uuid-1'): PlannedLink => ({
  taskKey: 't1',
  source: 'linear',
  externalId,
})

const withLinear = (linear: IssueProvider) =>
  ({ linear, github: stubProvider({ id: 'github' }) }) as Record<'linear' | 'github', IssueProvider>

describe('createIssueLinkResolver', () => {
  it('returns the identifier and url the provider reports', async () => {
    const get = vi.fn(async () => detail('ENG-214', 'https://linear.app/acme/issue/ENG-214'))
    const resolve = createIssueLinkResolver(withLinear(stubProvider({ get })))

    expect(await resolve(link())).toEqual({
      identifier: 'ENG-214',
      url: 'https://linear.app/acme/issue/ENG-214',
    })
    expect(get).toHaveBeenCalledWith('uuid-1')
  })

  it('resolves nothing and asks nothing when the provider is not connected', async () => {
    const get = vi.fn(async () => detail('ENG-214', 'https://x.test'))
    const resolve = createIssueLinkResolver(
      withLinear(stubProvider({ configuration: async () => 'noToken', get })),
    )

    expect(await resolve(link())).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('checks configuration once across many links', async () => {
    const configuration = vi.fn(async () => 'ready' as const)
    const resolve = createIssueLinkResolver(
      withLinear(stubProvider({ configuration, get: async () => detail('E-1', 'https://x.test') })),
    )

    await Promise.all([resolve(link('a')), resolve(link('b')), resolve(link('c'))])
    expect(configuration).toHaveBeenCalledTimes(1)
  })

  it('drops the source after an auth failure instead of retrying every issue', async () => {
    const get = vi.fn(async () => {
      throw new IssueApiError('auth', 'Linear rejected the token')
    })
    const resolve = createIssueLinkResolver(withLinear(stubProvider({ get })))

    expect(await resolve(link('a'))).toBeNull()
    expect(await resolve(link('b'))).toBeNull()
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('keeps going after a one-off failure', async () => {
    const get = vi
      .fn<IssueProvider['get']>()
      .mockRejectedValueOnce(new IssueApiError('network', 'offline'))
      .mockResolvedValueOnce(detail('ENG-9', 'https://linear.app/acme/issue/ENG-9'))
    const resolve = createIssueLinkResolver(withLinear(stubProvider({ get })))

    expect(await resolve(link('a'))).toBeNull()
    expect(await resolve(link('b'))).toEqual({
      identifier: 'ENG-9',
      url: 'https://linear.app/acme/issue/ENG-9',
    })
  })

  it('tells a deleted issue apart from one it cannot look up now', async () => {
    const resolve = createIssueLinkResolver(withLinear(stubProvider({ get: async () => null })))
    expect(await resolve(link())).toBe('gone')
  })
})
