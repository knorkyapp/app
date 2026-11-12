// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRateGate } from './gate'

/** A fake clock: `sleep` advances it, so no test really waits. */
function fakeDeps() {
  let clock = 0
  return {
    now: () => clock,
    sleep: async (ms: number) => {
      clock += ms
    },
    advance: (ms: number) => {
      clock += ms
    },
    at: () => clock,
  }
}

describe('createRateGate', () => {
  it('spaces consecutive calls by the minimum gap', async () => {
    const deps = fakeDeps()
    const gate = createRateGate(500, deps)
    const starts: number[] = []
    const call = () =>
      gate.run(async () => {
        starts.push(deps.at())
      })

    await Promise.all([call(), call(), call()])
    expect(starts).toEqual([0, 500, 1000])
  })

  it('does not wait when enough time already passed', async () => {
    const deps = fakeDeps()
    const gate = createRateGate(500, deps)
    await gate.run(async () => undefined)
    deps.advance(900)
    const at: number[] = []
    await gate.run(async () => {
      at.push(deps.at())
    })
    expect(at).toEqual([900])
  })

  it('keeps running later calls after one rejects', async () => {
    const deps = fakeDeps()
    const gate = createRateGate(500, deps)
    const failed = gate.run(async () => {
      throw new Error('boom')
    })
    await expect(failed).rejects.toThrow('boom')
    await expect(gate.run(async () => 'ok')).resolves.toBe('ok')
  })

  it('runs calls serially, not concurrently', async () => {
    const deps = fakeDeps()
    const gate = createRateGate(500, deps)
    const order: string[] = []
    // Each body records a start marker, yields control at least once (giving
    // a non-serialising gate the chance to let another call's body start
    // before this one finishes), then records an end marker. A serial gate
    // produces fully nested pairs; a concurrent one interleaves the starts.
    const makeCall = (label: string) => () =>
      gate.run(async () => {
        order.push(`${label}-start`)
        await Promise.resolve()
        order.push(`${label}-end`)
      })

    await Promise.all([makeCall('a')(), makeCall('b')(), makeCall('c')()])
    expect(order).toEqual(['a-start', 'a-end', 'b-start', 'b-end', 'c-start', 'c-end'])
  })
})
