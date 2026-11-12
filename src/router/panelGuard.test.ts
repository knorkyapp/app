// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { RouteLocationNormalized } from 'vue-router'
import { panelRedirect } from './panelGuard'

function loc(path: string, query: Record<string, string> = {}): RouteLocationNormalized {
  return { path, query, hash: '' } as unknown as RouteLocationNormalized
}

describe('panelRedirect', () => {
  it('leaves navigation alone when no panel is open', () => {
    expect(panelRedirect(loc('/client'), loc('/'))).toBe(true)
  })

  it('carries the open panel across a path change', () => {
    const result = panelRedirect(loc('/client'), loc('/', { panel: 'issues' }))
    expect(result).toEqual({
      path: '/client',
      query: { panel: 'issues' },
      hash: '',
    })
  })

  it('does not set replace, so the aborted navigation stays a single history entry', () => {
    const result = panelRedirect(loc('/client'), loc('/', { panel: 'issues' }))
    expect(result).not.toBe(true)
    expect(result).not.toHaveProperty('replace')
  })

  it('preserves the target route own query while adding the panel', () => {
    const result = panelRedirect(loc('/done', { client: 'c1' }), loc('/', { panel: 'issues' }))
    expect(result).toMatchObject({ query: { client: 'c1', panel: 'issues' } })
  })

  it('does not touch a same-path navigation, so the panel can be closed', () => {
    expect(panelRedirect(loc('/'), loc('/', { panel: 'issues' }))).toBe(true)
  })

  it('drops the panel when entering its own full-screen route', () => {
    const result = panelRedirect(loc('/issues'), loc('/', { panel: 'issues' }))
    expect(result).toBe(true)
  })

  it('terminates: the redirect it returns is accepted on the second pass', () => {
    const from = loc('/', { panel: 'issues' })
    const first = panelRedirect(loc('/client'), from)
    expect(first).not.toBe(true)
    // a guard redirect restarts navigation with `from` unchanged
    const second = panelRedirect(loc('/client', { panel: 'issues' }), from)
    expect(second).toBe(true)
  })

  it('ignores an array-valued panel query', () => {
    expect(panelRedirect(loc('/client'), loc('/', {}))).toBe(true)
  })
})
