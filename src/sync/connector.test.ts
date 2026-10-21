// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { ApiError, PROTOCOL, type OpResult, type SyncApi, type UploadOp } from './api'
import { MAX_OPS, SyncConnector } from './connector'
import { CONFLICT, PARENT_REFUSED, listRejections } from './rejections'
import { openFakeSyncDb, type FakeSyncDb } from './testing/fakeSyncDb'

/** An API whose uploads answer from `script`, one entry per request. */
function scriptedApi(script: Array<(ops: readonly UploadOp[]) => OpResult[] | Error>) {
  const requests: UploadOp[][] = []
  const api = {
    upload: vi.fn(async (_client: string, ops: readonly UploadOp[]) => {
      requests.push([...ops])
      const step = script.shift()
      if (!step) throw new Error('unexpected request')
      const answer = step(ops)
      if (answer instanceof Error) throw answer
      return answer
    }),
    powersyncToken: vi.fn(async () => ({ endpoint: 'https://sync.example', token: 'ps' })),
  }
  return { api: api as unknown as SyncApi, requests, raw: api }
}

const applied = (ops: readonly UploadOp[]): OpResult[] => ops.map(() => ({ status: 'applied' }))

function connector(db: FakeSyncDb, api: SyncApi | null, onPaused = vi.fn()) {
  return new SyncConnector({ api: () => api, columns: db.columns, onPaused })
}

function workspace(db: FakeSyncDb, id: string, name = 'WS') {
  db.raw
    .prepare(
      "INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES (?, ?, '#000000', 'now', 'now')",
    )
    .run(id, name)
  return db.queue({ op: 'PUT', type: 'workspaces', id, data: { name } })
}

describe('the sync connector', () => {
  it('uploads a transaction, all applied: the queue empties and nothing is recorded', async () => {
    const db = await openFakeSyncDb()
    workspace(db, 'w1')
    const { api } = scriptedApi([applied])
    await connector(db, api).uploadData(db.database)
    expect(db.queued()).toEqual([])
    expect(await listRejections(db.sql, true)).toEqual([])
  })

  it('sends nothing for an empty queue', async () => {
    const db = await openFakeSyncDb()
    const { raw } = scriptedApi([])
    await connector(db, raw as unknown as SyncApi).uploadData(db.database)
    expect(raw.upload).not.toHaveBeenCalled()
  })

  it('records a refused op with the row as it was, before completing', async () => {
    const db = await openFakeSyncDb()
    workspace(db, 'w1', 'Refused name')
    const { api } = scriptedApi([() => [{ status: 'rejected', code: 400, reason: 'bad name' }]])
    await connector(db, api).uploadData(db.database)
    const [rejection] = await listRejections(db.sql, false)
    expect(rejection).toMatchObject({
      tableName: 'workspaces',
      rowId: 'w1',
      op: 'PUT',
      code: 400,
      reason: 'bad name',
    })
    expect(JSON.parse(rejection.localRow!)).toMatchObject({ id: 'w1', name: 'Refused name' })
    expect(JSON.parse(rejection.localRow!)).not.toHaveProperty('_extra')
    expect(db.queued()).toEqual([])
  })

  it('records a refused op whose row is gone without a snapshot', async () => {
    const db = await openFakeSyncDb()
    db.queue({ op: 'DELETE', type: 'workspaces', id: 'gone' })
    const { api } = scriptedApi([() => [{ status: 'rejected', code: 403, reason: 'no' }]])
    await connector(db, api).uploadData(db.database)
    const [rejection] = await listRejections(db.sql, false)
    expect(rejection.localRow).toBeNull()
    expect(rejection.data).toBeNull()
  })

  it('completes ignored ops without recording them', async () => {
    const db = await openFakeSyncDb()
    workspace(db, 'w1')
    const { api } = scriptedApi([() => [{ status: 'ignored', reason: 'no such row' }]])
    await connector(db, api).uploadData(db.database)
    expect(db.queued()).toEqual([])
    expect(await listRejections(db.sql, true)).toEqual([])
  })

  it('sends at most MAX_OPS per request', async () => {
    const db = await openFakeSyncDb()
    for (let i = 0; i < MAX_OPS + 1; i++)
      db.queue({ op: 'PATCH', type: 'workspaces', id: `w${i}`, data: {} })
    const { api, requests } = scriptedApi([applied, applied])
    await connector(db, api).uploadData(db.database)
    expect(requests.map((r) => r.length)).toEqual([MAX_OPS, 1])
  })

  it('splits by body size, not just op count', async () => {
    const db = await openFakeSyncDb()
    const big = 'x'.repeat(400 * 1024)
    for (let i = 0; i < 4; i++)
      db.queue({ op: 'PATCH', type: 'workspaces', id: `w${i}`, data: { name: big } })
    const { api, requests } = scriptedApi([applied, applied, applied, applied])
    await connector(db, api).uploadData(db.database)
    expect(requests.every((r) => JSON.stringify(r).length <= 1024 * 1024)).toBe(true)
    expect(requests.flat()).toHaveLength(4)
  })

  it('splits a request refused as too large, and refuses a single op that still is', async () => {
    const db = await openFakeSyncDb()
    workspace(db, 'w1')
    workspace(db, 'w2')
    const tooLarge = () => new ApiError('refused', 'payload too large', 413)
    const { api, requests } = scriptedApi([tooLarge, applied, tooLarge])
    await connector(db, api).uploadData(db.database)
    expect(requests.map((r) => r.map((o) => o.id))).toEqual([['w1', 'w2'], ['w1'], ['w2']])
    const [rejection] = await listRejections(db.sql, false)
    expect(rejection).toMatchObject({ rowId: 'w2', code: 413 })
    expect(rejection.reason).toContain('too large to upload')
  })

  it('keeps the queue when the request as a whole is refused, or a later chunk fails', async () => {
    const db = await openFakeSyncDb()
    for (let i = 0; i < MAX_OPS * 2 + 1; i++)
      db.queue({ op: 'PATCH', type: 'workspaces', id: `w${i}`, data: {} })
    const { api } = scriptedApi([applied, () => new ApiError('retryable', '503: down', 503)])
    await expect(connector(db, api).uploadData(db.database)).rejects.toThrow('503')
    expect(db.queued()).toHaveLength(MAX_OPS * 2 + 1)

    const refused = scriptedApi([() => new ApiError('refused', 'missing header', 400)])
    await expect(connector(db, refused.api).uploadData(db.database)).rejects.toThrow(
      'missing header',
    )
    expect(db.queued()).toHaveLength(MAX_OPS * 2 + 1)
  })

  it('pauses sync on 426 and completes nothing', async () => {
    const db = await openFakeSyncDb()
    workspace(db, 'w1')
    const onPaused = vi.fn()
    const { api } = scriptedApi([() => new ApiError('upgrade-required', 'too old', 426)])
    await expect(connector(db, api, onPaused).uploadData(db.database)).rejects.toThrow('too old')
    expect(onPaused).toHaveBeenCalledWith(PROTOCOL)
    expect(db.queued()).toHaveLength(1)
  })

  it('carries a back-fill PUT’s metadata to the API', async () => {
    const db = await openFakeSyncDb()
    db.queue({ op: 'PUT', type: 'workspaces', id: 'w1', data: {}, metadata: 'backfill' })
    const { api, requests } = scriptedApi([applied])
    await connector(db, api).uploadData(db.database)
    expect(requests[0][0].metadata).toBe('backfill')
  })

  it('neither fetches credentials nor uploads while sync is off', async () => {
    const db = await openFakeSyncDb()
    workspace(db, 'w1')
    await expect(connector(db, null).fetchCredentials()).rejects.toThrow('sync is off')
    await expect(connector(db, null).uploadData(db.database)).rejects.toThrow('sync is off')
    expect(db.queued()).toHaveLength(1)
  })

  it('asks the API for the PowerSync credentials', async () => {
    const db = await openFakeSyncDb()
    const { api } = scriptedApi([])
    expect(await connector(db, api).fetchCredentials()).toEqual({
      endpoint: 'https://sync.example',
      token: 'ps',
    })
  })

  it('tells the sync details the service address, never the token', async () => {
    const db = await openFakeSyncDb()
    const { api } = scriptedApi([])
    const onCredentials = vi.fn()
    const c = new SyncConnector({
      api: () => api,
      columns: db.columns,
      onPaused: vi.fn(),
      onCredentials,
    })
    await c.fetchCredentials()
    expect(onCredentials.mock.calls).toEqual([['https://sync.example']])
  })
})

describe('conflicting inserts', () => {
  async function workspaceWithClientAndProject(db: FakeSyncDb) {
    db.raw.exec(`
      INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES ('w', 'W', '#000000', 'now', 'now');
      INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at) VALUES ('c', 'w', 'C', '#000000', 'now', 'now');
      INSERT INTO projects (id, workspace_id, client_id, name, color, created_at, updated_at) VALUES ('p', 'w', 'c', 'P', '#000000', 'now', 'now');
    `)
  }

  it('takes a refused conflicting insert and its subtree off the device before completing', async () => {
    const db = await openFakeSyncDb()
    await workspaceWithClientAndProject(db)
    db.queue({ op: 'PUT', type: 'clients', id: 'c', data: {} })
    db.queue({ op: 'PUT', type: 'projects', id: 'p', data: {}, txId: 2 })
    const { api } = scriptedApi([
      () => [{ status: 'rejected', code: CONFLICT, reason: 'duplicate' }],
    ])

    await connector(db, api).uploadData(db.database)

    expect(db.raw.prepare("SELECT count(*) AS n FROM clients WHERE id = 'c'").all()).toEqual([
      { n: 0 },
    ])
    expect(db.raw.prepare("SELECT count(*) AS n FROM projects WHERE id = 'p'").all()).toEqual([
      { n: 0 },
    ])
    // the child's own queued op is dropped, recorded instead
    expect(db.queued()).toEqual([])
    const recorded = await listRejections(db.sql, false)
    expect(recorded.map((r) => [r.tableName, r.code, r.reason]).sort()).toEqual([
      ['clients', CONFLICT, 'duplicate'],
      ['projects', CONFLICT, PARENT_REFUSED],
    ])
  })

  it('withdraws nothing for a conflict on an edit, or for another refusal of an insert', async () => {
    const db = await openFakeSyncDb()
    await workspaceWithClientAndProject(db)
    db.queue({ op: 'PATCH', type: 'clients', id: 'c', data: { name: 'x' } })
    db.queue({ op: 'PUT', type: 'projects', id: 'p', data: {} })
    const { api } = scriptedApi([
      () => [
        { status: 'rejected', code: CONFLICT, reason: 'dup' },
        { status: 'rejected', code: 400, reason: 'bad' },
      ],
    ])
    await connector(db, api).uploadData(db.database)
    expect(db.raw.prepare('SELECT count(*) AS n FROM clients').all()).toEqual([{ n: 1 }])
    expect(db.raw.prepare('SELECT count(*) AS n FROM projects').all()).toEqual([{ n: 1 }])
  })
})
