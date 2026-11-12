// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import { uuid } from './uuid'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('uuid', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is a version 4 UUID', () => {
    expect(uuid()).toMatch(V4)
  })

  /** An http page reached by its network address, e.g. a phone on the dev server. */
  it('works where crypto.randomUUID does not exist (not a secure page)', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })

    const ids = Array.from({ length: 200 }, uuid)

    for (const id of ids) expect(id).toMatch(V4)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
