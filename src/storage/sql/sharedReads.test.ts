// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SqlExecutor, SqlRow } from './executor'
import { forgetReadsUnderWay, keepReads, shareReads } from './sharedReads'

/** An executor whose reads answer when the test says so. */
function slowExecutor() {
  const reads: Array<{ sql: string; answer: (rows: SqlRow[]) => void; fail: (e: Error) => void }> =
    []
  const inner: SqlExecutor = {
    all: (sql) => new Promise((answer, fail) => reads.push({ sql, answer, fail })),
    transaction: (fn) => fn({} as never),
  }
  return { reads, db: shareReads(inner) }
}

describe('shareReads', () => {
  it('runs a read once for everyone who asks while it is under way', async () => {
    const { reads, db } = slowExecutor()
    const both = Promise.all([db.all('SELECT 1', ['a']), db.all('SELECT 1', ['a'])])

    expect(reads).toHaveLength(1)
    reads[0].answer([{ n: 1 }])
    expect(await both).toEqual([[{ n: 1 }], [{ n: 1 }]])
  })

  it('keeps nothing once the read has answered', async () => {
    const { reads, db } = slowExecutor()
    const first = db.all('SELECT 1')
    reads[0].answer([])
    await first

    void db.all('SELECT 1')
    expect(reads).toHaveLength(2)
  })

  it('keeps other statements and other values apart', () => {
    const { reads, db } = slowExecutor()
    void db.all('SELECT 1', ['a'])
    void db.all('SELECT 1', ['b'])
    void db.all('SELECT 1', [1])
    void db.all('SELECT 1', ['1'])
    void db.all('SELECT 2', ['a'])
    expect(reads).toHaveLength(5)
  })

  /** Otherwise a store that re-reads after its own write would miss that write. */
  it('does not answer a read asked for after a write with one begun before it', async () => {
    const { reads, db } = slowExecutor()
    void db.all('SELECT 1')
    await db.transaction(async () => undefined)
    void db.all('SELECT 1')
    expect(reads).toHaveLength(2)
  })

  it('counts a write that failed as a write', async () => {
    const { reads, db } = slowExecutor()
    void db.all('SELECT 1')
    await expect(
      db.transaction(async () => {
        throw new Error('no')
      }),
    ).rejects.toThrow('no')
    void db.all('SELECT 1')
    expect(reads).toHaveLength(2)
  })

  it('does not share across a change sync made', () => {
    const { reads, db } = slowExecutor()
    void db.all('SELECT 1')
    forgetReadsUnderWay()
    void db.all('SELECT 1')
    expect(reads).toHaveLength(2)
  })

  describe('during the launch', () => {
    async function answered() {
      const { reads, db } = slowExecutor()
      const stop = keepReads()
      const first = db.all('SELECT 1')
      reads[0].answer([{ n: 1 }])
      await first
      return { reads, db, stop }
    }

    it('answers again from a read that is done, until the launch is over', async () => {
      const { reads, db, stop } = await answered()
      expect(await db.all('SELECT 1')).toEqual([{ n: 1 }])
      expect(reads).toHaveLength(1)

      stop()
      void db.all('SELECT 1')
      expect(reads).toHaveLength(2)
    })

    it('reads anew after a write, and after what sync brought', async () => {
      const { reads, db, stop } = await answered()
      await db.transaction(async () => undefined)
      const second = db.all('SELECT 1')
      expect(reads).toHaveLength(2)
      reads[1].answer([])
      await second

      forgetReadsUnderWay()
      void db.all('SELECT 1')
      expect(reads).toHaveLength(3)
      stop()
    })

    it('does not keep a read that failed', async () => {
      const { reads, db } = slowExecutor()
      const stop = keepReads()
      const failed = db.all('SELECT 1')
      reads[0].fail(new Error('locked'))
      await expect(failed).rejects.toThrow('locked')

      void db.all('SELECT 1')
      expect(reads).toHaveLength(2)
      stop()
    })
  })

  it('tells everyone when the read fails, and reads again next time', async () => {
    const { reads, db } = slowExecutor()
    const both = Promise.allSettled([db.all('SELECT 1'), db.all('SELECT 1')])
    reads[0].fail(new Error('locked'))
    expect((await both).map((r) => r.status)).toEqual(['rejected', 'rejected'])

    void db.all('SELECT 1')
    expect(reads).toHaveLength(2)
  })
})
