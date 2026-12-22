import type { SqlExecutor, SqlRow, SqlTx, SqlValue } from './executor'

/**
 * Opening the app, several parts of the screen ask for the same lists at the
 * same moment: every task, every client. Here a read that is already on its
 * way answers everyone who asks the same thing before it is done, so the
 * database runs it once.
 *
 * Nothing is kept once a read has answered, so this is no cache and never
 * shows old rows; the one exception is the launch (`keepReads`). A read begun before a write must not answer someone who
 * asks after it: every write through the executor starts a new `generation`,
 * and only reads of the same generation are shared. What sync writes does not
 * come through here: `forgetReadsUnderWay` says so.
 */
let generation = 0

/** Rows changed outside the executor: a read asked for from now on runs anew. */
export function forgetReadsUnderWay(): void {
  generation++
}

let keeping = false

/**
 * While the signed-in web app holds its screens back for the first sync, the
 * title bar and `reloadSynced` read the very lists the page reads the moment
 * it may show. Until the returned function is called, an answered read goes on
 * answering the same question, so the page has them at once. The same rules
 * end it early: any write, and anything sync brought.
 */
export function keepReads(): () => void {
  keeping = true
  return () => {
    keeping = false
    forgetReadsUnderWay()
  }
}

export function shareReads(executor: SqlExecutor): SqlExecutor {
  const underWay = new Map<string, Promise<SqlRow[]>>()
  let seen = generation

  return {
    all(sql: string, params: readonly SqlValue[] = []): Promise<SqlRow[]> {
      if (seen !== generation) {
        underWay.clear()
        seen = generation
      }
      const key = JSON.stringify([sql, params])
      const same = underWay.get(key)
      if (same) return same
      const read = executor.all(sql, params)
      underWay.set(key, read)
      const drop = () => {
        if (underWay.get(key) === read) underWay.delete(key)
      }
      read.then(() => keeping || drop(), drop)
      return read
    },
    async transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
      try {
        return await executor.transaction(fn)
      } finally {
        forgetReadsUnderWay()
      }
    },
  }
}
