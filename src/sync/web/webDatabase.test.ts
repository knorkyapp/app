// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openFakePowerSync, type FakePowerSync } from '../testing/fakePowerSync'
import { checkSchema, stampSchema } from '../schemaStamp'

let fake: FakePowerSync

const last = new Map<string, Promise<unknown>>()

/** Runs `work` once all earlier work of this name has ended. */
function inTurn<T>(name: string, work: () => Promise<T>): Promise<T> {
  const mine = (last.get(name) ?? Promise.resolve()).then(work)
  last.set(
    name,
    mine.catch(() => undefined),
  )
  return mine
}

// The browser SDK needs a browser: its database is the fake on Node's SQLite.
vi.mock('@powersync/web', () => ({
  PowerSyncDatabase: function () {
    return Object.assign(Object.create(fake.db), {
      init: async () => undefined,
      updateSchema: async () => undefined,
      // tabs take turns writing to the one file
      writeTransaction: (fn: Parameters<typeof fake.db.writeTransaction>[0]) =>
        inTurn('write', () => fake.db.writeTransaction(fn)),
    })
  },
  Schema: class {},
  WASQLiteVFS: {},
}))

// The browser's locks, which Node has only since 24.5.
vi.stubGlobal('navigator', { locks: { request: inTurn } })

const { openWebDatabase } = await import('./webDatabase')

const workspaces = () => fake.raw.prepare('SELECT id FROM workspaces').all()
const queued = () => fake.raw.prepare('SELECT id FROM ps_crud').all()

/** A database with a row and a waiting change, without this build's stamp. */
beforeEach(async () => {
  fake = await openFakePowerSync()
  fake.raw.exec(`INSERT INTO workspaces (id, name, color, created_at, updated_at)
    VALUES ('w1', 'W', '#000000', 'x', 'x')`)
  fake.raw.exec(`INSERT INTO ps_crud (data, tx_id)
    VALUES ('{"op":"PUT","type":"workspaces","id":"w1","data":{"name":"W"}}', 1)`)
})

describe('opening a database of another schema', () => {
  it('touches nothing until the rebuild is confirmed', async () => {
    const beforeRebuild = vi.fn(async () => undefined)
    let confirm = () => {}
    const opening = openWebDatabase({
      confirmRebuild: () => new Promise((resolve) => (confirm = resolve)),
      beforeRebuild,
    })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(workspaces()).toHaveLength(1)
    expect(queued()).toHaveLength(1)
    expect(beforeRebuild).not.toHaveBeenCalled()

    confirm()
    await opening
    expect(beforeRebuild).toHaveBeenCalledTimes(1)
    expect(workspaces()).toHaveLength(0)
    expect(await checkSchema(fake.sql)).toBe('current')
  })

  /** Two tabs start together: the second must not drop what the first is downloading. */
  it('is done by one tab only', async () => {
    const beforeRebuild = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    const options = { confirmRebuild: async () => undefined, beforeRebuild }
    const first = openWebDatabase(options).then(() => {
      fake.raw.exec(`INSERT INTO workspaces (id, name, color, created_at, updated_at)
        VALUES ('downloaded', 'W', '#000000', 'x', 'x')`)
    })
    await Promise.all([first, openWebDatabase(options)])

    expect(beforeRebuild).toHaveBeenCalledTimes(1)
    expect(workspaces()).toEqual([{ id: 'downloaded' }])
  })

  it('asks also when no change is waiting: the rows would be gone all the same', async () => {
    fake.raw.exec('DELETE FROM ps_crud')
    const confirmRebuild = vi.fn(async () => undefined)
    await openWebDatabase({ confirmRebuild })
    expect(confirmRebuild).toHaveBeenCalledTimes(1)
  })

  it('does not ask for a database of this schema', async () => {
    await stampSchema(fake.sql)
    const confirmRebuild = vi.fn(async () => undefined)
    await openWebDatabase({ confirmRebuild })

    expect(confirmRebuild).not.toHaveBeenCalled()
    expect(workspaces()).toHaveLength(1)
  })
})
