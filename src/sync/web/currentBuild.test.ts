import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { BUILD_ID, type UpdateEnv } from '@/platform/webUpdate'
import { useSchemaUpgradeStore } from '@/stores/schemaUpgrade'
import { ASK_AGAIN_MS, untilCurrentBuild } from './currentBuild'

/** A server that gives `answers` in turn, then the last one for good. */
function makeEnv(...answers: (string | null)[]): UpdateEnv & { loads: string[]; asked: number } {
  const store = new Map<string, string>()
  const env = {
    loads: [] as string[],
    asked: 0,
    fetchBuildId: async () => answers[Math.min(env.asked++, answers.length - 1)],
    load: (href: string) => void env.loads.push(href),
    storage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    now: () => Date.now(),
  }
  return env
}

/** Starts waiting; `done` tells whether it has ended. */
function start(env: UpdateEnv) {
  const state = { done: false }
  void untilCurrentBuild(env).then(() => (state.done = true))
  return state
}

const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
})
afterEach(() => vi.useRealTimers())

describe('waiting for the word that this build is the current one', () => {
  it('goes on at once when the server has this build', async () => {
    const state = start(makeEnv(BUILD_ID))
    await settle()

    expect(state.done).toBe(true)
    expect(useSchemaUpgradeStore().needsConnection).toBe(false)
  })

  it('loads the app afresh when the server has another build, and does not go on', async () => {
    const env = makeEnv('another')
    const state = start(env)
    await settle()

    expect(env.loads).toEqual([window.location.href])
    expect(state.done).toBe(false)
  })

  it('says it needs a connection while the server cannot be asked', async () => {
    const state = start(makeEnv(null))
    await settle()

    expect(state.done).toBe(false)
    expect(useSchemaUpgradeStore().needsConnection).toBe(true)
  })

  it('asks again by itself after a while, and goes on', async () => {
    const state = start(makeEnv(null, BUILD_ID))
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS - 1)
    expect(state.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    expect(state.done).toBe(true)
    expect(useSchemaUpgradeStore().needsConnection).toBe(false)
  })

  it('asks again when told to', async () => {
    const state = start(makeEnv(null, BUILD_ID))
    await settle()
    useSchemaUpgradeStore().retryConnection()
    await settle()

    expect(state.done).toBe(true)
  })

  it('asks again when the connection is back', async () => {
    const state = start(makeEnv(null, BUILD_ID))
    await settle()
    window.dispatchEvent(new Event('online'))
    await settle()

    expect(state.done).toBe(true)
  })

  it('does not load afresh again right after it did: that would never end', async () => {
    const env = makeEnv('another')
    start(env)
    await settle()
    const state = start(env) // the page after that load
    await settle()

    expect(env.loads).toHaveLength(1)
    expect(state.done).toBe(false)
    expect(useSchemaUpgradeStore().needsConnection).toBe(true)
  })
})
