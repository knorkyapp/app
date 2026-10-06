/**
 * Runs one job at a time, and folds every request that arrives while a job
 * runs into a single follow-up run.
 *
 * Made for the timer store's re-reads of the running set: the heartbeat asks
 * for one every 15 seconds and every download from another device asks for
 * another, and two of them interleaving across their awaits would each rebase
 * the segments the other is banking from. One at a time rules that out. Folding
 * keeps it cheap: ten downloads landing during one re-read cause one more
 * re-read, not ten — the follow-up starts after all of them and so sees them all.
 *
 * `flag` asks something of the follow-up and sticks if any folded request asked
 * for it: the timer store's "also write the banked durations", so a heartbeat
 * folded into a read-only request still banks.
 */
export function createCoalescingQueue(job: (flag: boolean) => Promise<void>) {
  let running = false
  let next: {
    flag: boolean
    done: Promise<void>
    resolve: () => void
    reject: (e: unknown) => void
  } | null = null

  async function run(flag: boolean): Promise<void> {
    running = true
    try {
      await job(flag)
    } finally {
      running = false
      const follow = next
      next = null
      // The follow-up's outcome goes to the requests folded into it, through
      // `done`, never to this run's caller.
      if (follow) run(follow.flag).then(follow.resolve, follow.reject)
    }
  }

  return function request(flag: boolean): Promise<void> {
    if (!running) return run(flag)
    if (next) {
      next.flag ||= flag
      return next.done
    }
    let resolve!: () => void
    let reject!: (e: unknown) => void
    const done = new Promise<void>((res, rej) => {
      resolve = res
      reject = rej
    })
    next = { flag, done, resolve, reject }
    return done
  }
}
