// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick, ref } from 'vue'
import { IssueApiError, type ExternalIssue, type IssueProvider } from './types'
import { LOOKUP_DEBOUNCE_MS, useIssueLookup } from './useIssueLookup'

function issue(over: Partial<ExternalIssue> = {}): ExternalIssue {
  return {
    source: 'linear',
    externalId: 'uuid-1',
    identifier: 'ENG-555',
    title: 'Fix the thing',
    url: 'https://linear.app/x/issue/ENG-555',
    stateName: 'Todo',
    status: null,
    kind: 'issue',
    ...over,
  }
}

function provider(id: IssueProvider['id'], over: Partial<IssueProvider> = {}): IssueProvider {
  return {
    id,
    configuration: async () => 'ready',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    resolve: async () => [],
    ...over,
  }
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(LOOKUP_DEBOUNCE_MS)
  await nextTick()
}

describe('useIssueLookup', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('stays idle without a reference and asks nothing', async () => {
    const resolve = vi.fn(async () => [issue()])
    const lookup = useIssueLookup(ref('plain words'), {
      linear: provider('linear', { resolve }),
      github: provider('github'),
    })
    await settle()
    expect(lookup.state.value.kind).toBe('idle')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('resolves a Linear reference after the debounce and lands on the one match', async () => {
    const resolve = vi.fn(async () => [issue()])
    const title = ref('')
    const lookup = useIssueLookup(title, {
      linear: provider('linear', { resolve }),
      github: provider('github'),
    })

    title.value = 'Work on #ENG-555'
    await nextTick()
    expect(lookup.state.value.kind).toBe('searching')
    expect(resolve).not.toHaveBeenCalled() // not before the debounce

    await settle()
    expect(resolve).toHaveBeenCalledWith('ENG-555', expect.any(AbortSignal))
    expect(lookup.issue.value?.identifier).toBe('ENG-555')
  })

  it('does not ask again while typing around the same reference', async () => {
    const resolve = vi.fn(async () => [issue()])
    const title = ref('#ENG-555')
    useIssueLookup(title, { linear: provider('linear', { resolve }), github: provider('github') })
    await settle()
    expect(resolve).toHaveBeenCalledTimes(1)

    title.value = '#ENG-555 and more words'
    await settle()
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('accepting takes the issue title and keeps the link although the reference is gone', async () => {
    const resolve = vi.fn(async () => [issue()])
    const title = ref('#ENG-555')
    const lookup = useIssueLookup(title, {
      linear: provider('linear', { resolve }),
      github: provider('github'),
    })
    await settle()

    lookup.accept()
    expect(title.value).toBe('Fix the thing')
    await nextTick()
    expect(lookup.issue.value?.externalId).toBe('uuid-1')

    title.value = 'Fix the thing properly'
    await settle()
    expect(lookup.issue.value?.externalId).toBe('uuid-1')
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('offers a choice when GitHub answers with several, and pins the pick', async () => {
    const a = issue({ source: 'github', externalId: 'g1', identifier: 'web#2343' })
    const b = issue({ source: 'github', externalId: 'g2', identifier: 'api#2343' })
    const title = ref('#2343')
    const lookup = useIssueLookup(title, {
      linear: provider('linear'),
      github: provider('github', { resolve: async () => [a, b] }),
    })
    await settle()
    expect(lookup.state.value.kind).toBe('choose')

    lookup.choose(b)
    expect(lookup.issue.value?.externalId).toBe('g2')
  })

  it('reports not found, an unconfigured provider, and a failure as such', async () => {
    const missing = useIssueLookup(ref('#ENG-1'), {
      linear: provider('linear', { resolve: async () => [] }),
      github: provider('github'),
    })
    await settle()
    expect(missing.state.value).toMatchObject({ kind: 'notFound', reference: 'ENG-1' })

    const unset = useIssueLookup(ref('#ENG-1'), {
      linear: provider('linear', { configuration: async () => 'noToken' }),
      github: provider('github'),
    })
    await settle()
    expect(unset.state.value).toMatchObject({ kind: 'unconfigured', configuration: 'noToken' })

    const broken = useIssueLookup(ref('#ENG-1'), {
      linear: provider('linear', {
        resolve: async () => {
          throw new IssueApiError('rateLimit', 'slow down')
        },
      }),
      github: provider('github'),
    })
    await settle()
    expect(broken.state.value).toMatchObject({ kind: 'error' })
  })

  it('a dismissed reference stays dismissed until another one is typed', async () => {
    const resolve = vi.fn(async () => [issue()])
    const title = ref('#ENG-555')
    const lookup = useIssueLookup(title, {
      linear: provider('linear', { resolve }),
      github: provider('github'),
    })
    await settle()
    expect(lookup.issue.value).not.toBeNull()

    lookup.dismiss()
    expect(lookup.issue.value).toBeNull()
    title.value = '#ENG-555 still'
    await settle()
    expect(lookup.state.value.kind).toBe('idle')
    expect(resolve).toHaveBeenCalledTimes(1)

    title.value = '#ENG-556'
    await settle()
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(lookup.state.value.kind).toBe('found')
  })

  it('drops a stale answer when the reference changes mid-flight', async () => {
    let release: (v: ExternalIssue[]) => void = () => {}
    const slow = new Promise<ExternalIssue[]>((r) => (release = r))
    const title = ref('#ENG-1')
    const lookup = useIssueLookup(title, {
      linear: provider('linear', {
        resolve: async (text) => (text === 'ENG-1' ? slow : [issue({ identifier: 'ENG-2' })]),
      }),
      github: provider('github'),
    })
    await settle() // ENG-1 request is in flight, unanswered

    title.value = '#ENG-2'
    await settle()
    release([issue({ identifier: 'ENG-1' })]) // the old answer arrives late
    await nextTick()
    expect(lookup.issue.value?.identifier).toBe('ENG-2')
  })
})
