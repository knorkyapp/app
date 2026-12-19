import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type RouteLocationNormalized } from 'vue-router'
import { animates, installViewTransitions } from './viewTransition'

function at(path: string, query: Record<string, string> = {}): RouteLocationNormalized {
  return { path, query } as unknown as RouteLocationNormalized
}

function withTransitions(reduced = false) {
  const start = vi.fn((update: () => Promise<void>) => {
    void update()
  })
  Object.assign(document, { startViewTransition: start })
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: reduced })),
  )
  return start
}

afterEach(() => {
  delete (document as { startViewTransition?: unknown }).startViewTransition
  vi.unstubAllGlobals()
})

describe('animates', () => {
  it('animates the move from the notes to a note and back', () => {
    withTransitions()
    expect(animates(at('/notes/n1'), at('/notes'))).toBe(true)
    expect(animates(at('/notes'), at('/notes/n1'))).toBe(true)
    expect(animates(at('/notes/n1'), at('/clients/c1'))).toBe(true)
  })

  it('leaves other moves, and moves with a side panel open, alone', () => {
    withTransitions()
    expect(animates(at('/clients'), at('/notes'))).toBe(false)
    expect(animates(at('/notes/n1', { panel: 'notes' }), at('/'))).toBe(false)
    expect(animates(at('/'), at('/notes/n1', { panel: 'notes' }))).toBe(false)
    expect(animates(at('/notes/n1'), at('/notes/n1'))).toBe(false)
  })

  it('does not animate without View Transitions or when less motion is asked for', () => {
    expect(animates(at('/notes/n1'), at('/notes'))).toBe(false)
    withTransitions(true)
    expect(animates(at('/notes/n1'), at('/notes'))).toBe(false)
  })
})

describe('installViewTransitions', () => {
  function router() {
    const r = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:any(.*)*', component: { render: () => null } }],
    })
    installViewTransitions(r)
    return r
  }

  it('wraps the move to a note in a view transition that ends once the page is drawn', async () => {
    let finished: Promise<void> | undefined
    const start = vi.fn((update: () => Promise<void>) => {
      finished = update()
    })
    Object.assign(document, { startViewTransition: start })
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    )
    const r = router()
    await r.push('/notes')
    expect(start).not.toHaveBeenCalled()
    await r.push('/notes/n1')
    expect(start).toHaveBeenCalledOnce()
    await expect(finished).resolves.toBeUndefined()
    expect(r.currentRoute.value.path).toBe('/notes/n1')
  })

  it('navigates as usual where nothing animates', async () => {
    const r = router()
    await r.push('/notes/n1')
    expect(r.currentRoute.value.path).toBe('/notes/n1')
  })
})
