// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createCoalescingQueue } from './coalescingQueue'

/** A job whose runs finish only when the test says so. */
function controlledJob() {
  const runs: { flag: boolean; finish: () => void; fail: (e: Error) => void }[] = []
  let active = 0
  let maxActive = 0
  const job = (flag: boolean) =>
    new Promise<void>((resolve, reject) => {
      active++
      maxActive = Math.max(maxActive, active)
      runs.push({
        flag,
        finish: () => {
          active--
          resolve()
        },
        fail: (e) => {
          active--
          reject(e)
        },
      })
    })
  return { job, runs, maxActive: () => maxActive }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('createCoalescingQueue', () => {
  it('runs a request at once when nothing is running', async () => {
    const { job, runs } = controlledJob()
    const request = createCoalescingQueue(job)
    const done = request(false)
    expect(runs).toHaveLength(1)
    runs[0].finish()
    await done
  })

  it('never runs two jobs at the same time', async () => {
    const { job, runs, maxActive } = controlledJob()
    const request = createCoalescingQueue(job)
    void request(false)
    void request(false)
    expect(runs).toHaveLength(1)
    runs[0].finish()
    await tick()
    expect(runs).toHaveLength(2)
    runs[1].finish()
    await tick()
    expect(maxActive()).toBe(1)
  })

  it('folds every request made during a run into one follow-up', async () => {
    const { job, runs } = controlledJob()
    const request = createCoalescingQueue(job)
    void request(false)
    const later = [request(false), request(false), request(false)]
    runs[0].finish()
    await tick()
    expect(runs).toHaveLength(2)
    runs[1].finish()
    await Promise.all(later)
    expect(runs).toHaveLength(2)
  })

  it('keeps the flag if any folded request asked for it', async () => {
    const { job, runs } = controlledJob()
    const request = createCoalescingQueue(job)
    void request(false)
    void request(false)
    void request(true)
    void request(false)
    runs[0].finish()
    await tick()
    expect(runs[1].flag).toBe(true)
    runs[1].finish()
  })

  it('still runs the follow-up when the run before it failed', async () => {
    const { job, runs } = controlledJob()
    const request = createCoalescingQueue(job)
    const first = request(false)
    const second = request(true)
    runs[0].fail(new Error('database gone'))
    await expect(first).rejects.toThrow('database gone')
    await tick()
    expect(runs).toHaveLength(2)
    runs[1].finish()
    await second
  })

  it('tells the requests folded into a failed follow-up that it failed', async () => {
    const { job, runs } = controlledJob()
    const request = createCoalescingQueue(job)
    void request(false)
    const second = request(false)
    runs[0].finish()
    await tick()
    runs[1].fail(new Error('again'))
    await expect(second).rejects.toThrow('again')
  })
})
