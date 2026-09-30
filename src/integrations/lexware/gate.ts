/**
 * A serial gate that never lets two calls start closer together than
 * `minGapMs`. Lexware allows 2 requests per second per key; going over returns
 * 429 and the call is not performed at all.
 *
 * `now` and `sleep` are injected so tests can drive a fake clock instead of
 * really waiting half a second per assertion.
 */
export interface GateDeps {
  now: () => number
  sleep: (ms: number) => Promise<void>
}

export interface RateGate {
  run<T>(fn: () => Promise<T>): Promise<T>
}

export const realGateDeps: GateDeps = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export function createRateGate(minGapMs: number, deps: GateDeps = realGateDeps): RateGate {
  let tail: Promise<unknown> = Promise.resolve()
  // -Infinity, not 0: a gate created long after the epoch must not think it
  // already waited, and a gate created at t=0 must not stall its first call.
  let lastStart = -Infinity

  return {
    run<T>(fn: () => Promise<T>): Promise<T> {
      const result = tail.then(async () => {
        const wait = minGapMs - (deps.now() - lastStart)
        if (wait > 0) await deps.sleep(wait)
        lastStart = deps.now()
        return fn()
      })
      // The chain must swallow rejections: a failed call that stayed on `tail`
      // would poison every call queued behind it.
      tail = result.then(
        () => undefined,
        () => undefined,
      )
      return result
    },
  }
}
