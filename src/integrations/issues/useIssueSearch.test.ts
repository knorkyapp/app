import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useIssueSearch } from './useIssueSearch'
import { IssueApiError, type ExternalIssue, type IssueProvider } from './types'

const issue: ExternalIssue = {
  source: 'linear',
  externalId: 'uuid-1',
  identifier: 'ENG-214',
  title: 'Fix login',
  url: 'https://linear.app/acme/issue/ENG-214',
  stateName: null,
  status: null,
  kind: 'issue',
}

function fakeProvider(over: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id: 'linear',
    configuration: async () => 'ready',
    search: async () => [issue],
    // unused here: this composable only drives search
    suggest: async () => [],
    get: async () => null,
    resolve: async () => [],
    ...over,
  }
}

describe('useIssueSearch', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  // A caller uses `pending` to tell "nothing sent yet" apart from "sent and
  // came back empty" — `loading` alone can't, since it stays false for the
  // whole debounce window.
  it('is pending from the moment a query is queued until its debounce fires', async () => {
    const s = useIssueSearch(fakeProvider())
    expect(s.pending.value).toBe(false)

    s.search('abc')
    expect(s.pending.value).toBe(true)
    expect(s.loading.value).toBe(false)

    await vi.advanceTimersByTimeAsync(300)
    expect(s.pending.value).toBe(false)
  })

  it('clears pending when the query is cleared without ever firing', async () => {
    const s = useIssueSearch(fakeProvider())
    s.search('abc')
    expect(s.pending.value).toBe(true)
    s.search('   ')
    expect(s.pending.value).toBe(false)
  })

  it('debounces before hitting the provider', async () => {
    const search = vi.fn<(query: string) => Promise<ExternalIssue[]>>(async () => [issue])
    const s = useIssueSearch(fakeProvider({ search }))

    s.search('a')
    s.search('ab')
    s.search('abc')
    expect(search).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(300)
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0]).toBe('abc')
    expect(s.results.value).toEqual([issue])
  })

  it('clears results for an empty query without calling the provider', async () => {
    const search = vi.fn(async () => [issue])
    const s = useIssueSearch(fakeProvider({ search }))
    s.search('abc')
    await vi.advanceTimersByTimeAsync(300)
    s.search('   ')
    await vi.advanceTimersByTimeAsync(300)
    expect(s.results.value).toEqual([])
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('exposes a provider error', async () => {
    const s = useIssueSearch(
      fakeProvider({
        search: async () => {
          throw new IssueApiError('auth', 'Linear rejected the token')
        },
      }),
    )
    s.search('abc')
    await vi.advanceTimersByTimeAsync(300)
    expect(s.error.value).toMatchObject({ kind: 'auth' })
    expect(s.loading.value).toBe(false)
  })

  it('keeps the previous results when a later search fails', async () => {
    let fail = false
    const s = useIssueSearch(
      fakeProvider({
        search: async () => {
          if (fail) throw new IssueApiError('network', 'offline')
          return [issue]
        },
      }),
    )
    s.search('abc')
    await vi.advanceTimersByTimeAsync(300)
    expect(s.results.value).toEqual([issue])

    fail = true
    s.search('abcd')
    await vi.advanceTimersByTimeAsync(300)
    expect(s.error.value).toMatchObject({ kind: 'network' })
    expect(s.results.value).toEqual([issue]) // the last results stay on screen
  })

  // Reproduces clearing the search box while a request is in flight: search('')
  // aborts `inFlight` directly without starting a new run, so the rejection
  // lands on the very same controller — the "superseded request" guard never
  // sees it, only the abort check does.
  it('ignores an aborted request instead of reporting it', async () => {
    let reject!: (err: unknown) => void
    const s = useIssueSearch(
      fakeProvider({
        search: () => new Promise((_resolve, r) => (reject = r)),
      }),
    )
    s.search('abc')
    await vi.advanceTimersByTimeAsync(300) // request now in flight
    s.search('') // user clears the box mid-flight -> aborts the in-flight controller
    reject(new DOMException('aborted', 'AbortError'))
    await vi.advanceTimersByTimeAsync(0)
    expect(s.error.value).toBeNull()
  })

  // The real @tauri-apps/plugin-http transport throws a bare Error on
  // cancellation, not a DOMException — detection must not depend on shape.
  it('ignores an aborted request that rejects with a plain Error, matching the real transport', async () => {
    let reject!: (err: unknown) => void
    const s = useIssueSearch(
      fakeProvider({
        search: () => new Promise((_resolve, r) => (reject = r)),
      }),
    )
    s.search('abc')
    await vi.advanceTimersByTimeAsync(300)
    s.search('') // user clears the box mid-flight -> aborts the in-flight controller
    reject(new Error('Request cancelled'))
    await vi.advanceTimersByTimeAsync(0)
    expect(s.error.value).toBeNull()
  })

  it('ignores a stale rejection that arrives after a newer request already succeeded', async () => {
    type Deferred = { resolve: (found: ExternalIssue[]) => void; reject: (err: unknown) => void }
    const deferreds: Deferred[] = []
    const search = vi.fn<(query: string) => Promise<ExternalIssue[]>>(
      () =>
        new Promise((resolve, reject) => {
          deferreds.push({ resolve, reject })
        }),
    )
    const s = useIssueSearch(fakeProvider({ search }))
    const secondIssue: ExternalIssue = { ...issue, externalId: 'uuid-2', identifier: 'ENG-215' }

    // Two searches far enough apart that each clears debounce and starts its own
    // in-flight request — abort() is called on the first, but this fake (like a
    // real fetch/abort race) doesn't respect the signal, so both settle regardless.
    s.search('abc')
    await vi.advanceTimersByTimeAsync(300)
    s.search('abcd')
    await vi.advanceTimersByTimeAsync(300)
    expect(deferreds).toHaveLength(2)

    deferreds[1].resolve([secondIssue])
    await vi.advanceTimersByTimeAsync(0)
    expect(s.results.value).toEqual([secondIssue])

    deferreds[0].reject(new IssueApiError('network', 'stale timeout'))
    await vi.advanceTimersByTimeAsync(0)
    expect(s.error.value).toBeNull()
    expect(s.results.value).toEqual([secondIssue])
  })
})
