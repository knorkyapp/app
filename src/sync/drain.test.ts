// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { ApiError, type OpResult, type SyncApi, type UploadOp } from './api'
import { SyncConnector } from './connector'
import { drainQueue } from './drain'
import { openFakeSyncDb, type FakeSyncDb } from './testing/fakeSyncDb'

/** An API whose uploads answer from `script`, one entry per request. */
function scriptedApi(script: Array<(ops: readonly UploadOp[]) => OpResult[] | Error>) {
  const upload = vi.fn(async (_client: string, ops: readonly UploadOp[]) => {
    const step = script.shift()
    if (!step) throw new Error('unexpected request')
    const answer = step(ops)
    if (answer instanceof Error) throw answer
    return answer
  })
  return { api: { upload } as unknown as SyncApi, upload }
}

const applied = (ops: readonly UploadOp[]): OpResult[] => ops.map(() => ({ status: 'applied' }))

function connector(db: FakeSyncDb, api: SyncApi) {
  return new SyncConnector({ api: () => api, columns: db.columns, onPaused: vi.fn() })
}

/** Two transactions: two changes to one workspace, then one to another. */
async function queued() {
  const db = await openFakeSyncDb()
  db.queue({ op: 'PUT', type: 'workspaces', id: 'w1', data: { name: 'A' }, txId: 1 })
  db.queue({ op: 'PATCH', type: 'workspaces', id: 'w1', data: { name: 'B' }, txId: 1 })
  db.queue({ op: 'PUT', type: 'workspaces', id: 'w2', data: { name: 'C' }, txId: 2 })
  return db
}

describe('drainQueue', () => {
  it('uploads transaction after transaction until the queue is empty, saying how many wait', async () => {
    const db = await queued()
    const { api, upload } = scriptedApi([applied, applied])
    const progress: number[] = []

    await drainQueue(db.database, db.sql, connector(db, api), (n) => progress.push(n))

    expect(upload).toHaveBeenCalledTimes(2)
    expect(db.queued()).toEqual([])
    expect(progress).toEqual([3, 1, 0])
  })

  it('sends nothing for an empty queue', async () => {
    const db = await openFakeSyncDb()
    const { api, upload } = scriptedApi([])
    const progress: number[] = []

    await drainQueue(db.database, db.sql, connector(db, api), (n) => progress.push(n))

    expect(upload).not.toHaveBeenCalled()
    expect(progress).toEqual([0])
  })

  it('stops at a failed upload: what went up is completed, the rest still waits', async () => {
    const db = await queued()
    const { api } = scriptedApi([applied, () => new ApiError('retryable', 'Failed to fetch')])

    await expect(drainQueue(db.database, db.sql, connector(db, api))).rejects.toThrow(
      'Failed to fetch',
    )

    expect(db.queued().map((q) => JSON.parse(q.data).id)).toEqual(['w2'])
  })

  it('refuses to loop when an upload leaves the queue as it was', async () => {
    const db = await queued()
    const stuck = { uploadData: vi.fn(async () => undefined) }

    await expect(drainQueue(db.database, db.sql, stuck)).rejects.toThrow('did not shrink')

    expect(stuck.uploadData).toHaveBeenCalledTimes(1)
  })
})
