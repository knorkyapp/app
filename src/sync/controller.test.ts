// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { ApiError, PROTOCOL, type AccessTokenSource } from './api'
import { SyncController, type SyncMarkers, type SyncSession } from './controller'
import { listRejections } from './rejections'
import { rebuildTables } from './rebuild'
import { triggersInstalled } from './triggers'
import type { SyncStatusView } from './status'
import { openFakePowerSync, type FakePowerSync } from './testing/fakePowerSync'

const STAMP = "'2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'"

function memoryMarkers(): SyncMarkers & { values: Record<string, unknown> } {
  const values: Record<string, unknown> = { needsResync: false, pausedFor: null, enabledFor: null }
  return {
    values,
    needsResync: () => values.needsResync as boolean,
    setNeedsResync: (v) => (values.needsResync = v),
    pausedFor: () => values.pausedFor as number | null,
    setPausedFor: (v) => (values.pausedFor = v),
    enabledFor: () => values.enabledFor as string | null,
    setEnabledFor: (v) => (values.enabledFor = v),
  }
}

interface Harness {
  ps: FakePowerSync
  controller: SyncController
  markers: ReturnType<typeof memoryMarkers>
  views: SyncStatusView[]
  server: {
    hasData: boolean
    down: boolean
    uploadStatus: number
    /** The protocols `/sync/status` says it takes; none named when unset. */
    range?: { minProtocol: number; protocol: number }
  }
  session: SyncSession
  tokens: AccessTokenSource
}

async function harness(
  options: { markers?: ReturnType<typeof memoryMarkers>; ps?: FakePowerSync } = {},
): Promise<Harness> {
  const ps = options.ps ?? (await openFakePowerSync())
  const markers = options.markers ?? memoryMarkers()
  const views: SyncStatusView[] = []
  const server: Harness['server'] = { hasData: false, down: false, uploadStatus: 200 }
  const controller = new SyncController({
    db: ps.db,
    columns: ps.columns,
    markers,
    events: { status: (v) => views.push(v), applied: () => undefined },
    deviceId: 'device-1',
    rebuildTables,
    fetch: async (url) => {
      if (server.down) throw new TypeError('Failed to fetch')
      if (String(url).endsWith('/sync/upload')) {
        return new Response('{"error":"too old"}', { status: server.uploadStatus })
      }
      if (String(url).endsWith('/sync/status')) {
        return new Response(
          JSON.stringify({
            hasData: server.hasData,
            rows: server.hasData ? 9 : 0,
            ...server.range,
          }),
        )
      }
      return new Response('{}', { status: 404 })
    },
  })
  return {
    ps,
    controller,
    markers,
    views,
    server,
    session: { subject: 'user-1', apiUrl: 'https://api.example' },
    tokens: { accessToken: async () => 'token' },
  }
}

const workspace = (h: Harness, id: string, name = 'WS') =>
  h.ps.raw.exec(
    `INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES ('${id}', '${name}', '#000000', ${STAMP})`,
  )
/** A task holding a number the server gave it, with its workspace and project. */
const numberedTask = (h: Harness) =>
  h.ps.raw.exec(
    `INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES ('w', 'WS', '#000000', ${STAMP});
     INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at) VALUES ('p', 'w', 'P', '#000000', ${STAMP});
     INSERT INTO tasks (id, project_id, title, number, created_at, updated_at) VALUES ('t', 'p', 'T', 7, ${STAMP})`,
  )
const taskNumber = (h: Harness) =>
  (
    h.ps.raw.prepare("SELECT number FROM tasks WHERE id = 't'").all()[0] as {
      number: number | null
    }
  ).number
const queue = (h: Harness) => h.ps.queued().map((q) => JSON.parse(q.data))
const count = (h: Harness, table: string) =>
  (h.ps.raw.prepare(`SELECT count(*) AS n FROM ${table}`).all()[0] as { n: number }).n
const installed = (h: Harness) => triggersInstalled(h.ps.sql)

async function enabled(h: Harness): Promise<void> {
  await h.controller.enable(h.session, h.tokens, 'connect')
}

describe('a first sign-in', () => {
  it('on a fresh device against an empty account: nothing to ask', async () => {
    const h = await harness()
    expect(await h.controller.prepare(h.session, h.tokens)).toEqual({
      alreadyEnabled: false,
      localRows: 0,
      serverHasData: false,
      switchedFrom: null,
    })
  })

  it('counts local rows and asks the server whether it has data', async () => {
    const h = await harness()
    workspace(h, 'w')
    workspace(h, 'w2')
    h.server.hasData = true
    expect(await h.controller.prepare(h.session, h.tokens)).toMatchObject({
      localRows: 2,
      serverHasData: true,
    })
  })

  it('does not ask the server when sync is already on', async () => {
    const h = await harness()
    await enabled(h)
    h.server.down = true
    expect(await h.controller.prepare(h.session, h.tokens)).toMatchObject({ alreadyEnabled: true })
  })

  it('reports an unreachable server', async () => {
    const h = await harness()
    h.server.down = true
    await expect(h.controller.prepare(h.session, h.tokens)).rejects.toMatchObject({
      kind: 'retryable',
    })
  })

  it('discard empties every synced table, queues nothing, and turns sync on', async () => {
    const h = await harness()
    workspace(h, 'w')
    await h.controller.enable(h.session, h.tokens, 'discard')
    expect(count(h, 'workspaces')).toBe(0)
    expect(queue(h)).toEqual([])
    expect(await installed(h)).toBe(true)
    expect(h.ps.connected).toBe(true)
  })

  it('upload queues one back-fill PUT per row', async () => {
    const h = await harness()
    workspace(h, 'w')
    await h.controller.enable(h.session, h.tokens, 'upload')
    const backfilled = h.ps.raw.prepare('SELECT type, id, metadata FROM powersync_crud').all()
    expect(backfilled).toEqual([{ type: 'workspaces', id: 'w', metadata: 'backfill' }])
    expect(await installed(h)).toBe(true)
  })

  it('upload forgets the local task numbers before the back-fill, queuing nothing for it', async () => {
    const h = await harness()
    numberedTask(h)
    await h.controller.enable(h.session, h.tokens, 'upload')
    expect(taskNumber(h)).toBeNull()
    const ops = h.ps.raw.prepare('SELECT type, metadata FROM powersync_crud').all()
    expect(ops).toEqual([
      { type: 'workspaces', metadata: 'backfill' },
      { type: 'projects', metadata: 'backfill' },
      { type: 'tasks', metadata: 'backfill' },
    ])
  })

  it('refuses a second upload once sync is on', async () => {
    const h = await harness()
    await enabled(h)
    await expect(h.controller.enable(h.session, h.tokens, 'upload')).rejects.toThrow('already on')
  })

  it('refuses to connect a device with local rows and no triggers', async () => {
    const h = await harness()
    workspace(h, 'w')
    await expect(enabled(h)).rejects.toThrow('choose whether to upload or discard')
    expect(await installed(h)).toBe(false)
  })

  it('connects an empty device without a back-fill, and keeps the queue when already on', async () => {
    const h = await harness()
    await enabled(h)
    expect(h.ps.raw.prepare('SELECT count(*) AS n FROM powersync_crud').all()).toEqual([{ n: 0 }])
    workspace(h, 'w')
    await enabled(h)
    expect(queue(h)).toHaveLength(1)
  })

  it('stops showing off once enabled, and records the account', async () => {
    const h = await harness()
    await enabled(h)
    h.ps.setStatus({ connected: true })
    await new Promise((r) => setTimeout(r, 0))
    expect(h.controller.latestStatus().state).toBe('online')
    expect(h.markers.values.enabledFor).toBe('user-1')
  })

  it('queues a local write once sync is on — the triggers work', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w', 'New')
    h.ps.raw.exec("UPDATE workspaces SET name = 'Renamed' WHERE id = 'w'")
    expect(queue(h).map((q) => [q.op, q.data])).toEqual([
      ['PUT', expect.objectContaining({ name: 'New' })],
      ['PATCH', { name: 'Renamed' }],
    ])
  })
})

describe('launch', () => {
  it('does nothing when signed out, or when sync was off', async () => {
    const h = await harness()
    expect(await h.controller.resume(null, h.tokens)).toBe(false)
    expect(await h.controller.resume(h.session, h.tokens)).toBe(false)
    expect(h.ps.connects).toBe(0)
  })

  it('reinstalls the triggers and connects when sync was on', async () => {
    const h = await harness()
    await enabled(h)
    const again = await harness({ ps: h.ps, markers: h.markers })
    expect(await again.controller.resume(h.session, h.tokens)).toBe(true)
    expect(h.ps.connects).toBe(2)
  })

  it('stays paused for a refused protocol, and says so', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.pausedFor = PROTOCOL
    const again = await harness({ ps: h.ps, markers: h.markers })
    expect(await again.controller.resume(h.session, h.tokens)).toBe(false)
    expect(again.controller.latestStatus().state).toBe('paused')
  })

  it('stays paused while the server still refuses this protocol', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.pausedFor = PROTOCOL
    const again = await harness({ ps: h.ps, markers: h.markers })
    again.server.range = { minProtocol: PROTOCOL + 1, protocol: PROTOCOL + 1 }
    expect(await again.controller.resume(h.session, h.tokens)).toBe(false)
    expect(h.markers.values.pausedFor).toBe(PROTOCOL)
  })

  it('ends the pause once the server takes this protocol again', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.pausedFor = PROTOCOL
    const again = await harness({ ps: h.ps, markers: h.markers })
    again.server.range = { minProtocol: PROTOCOL - 1, protocol: PROTOCOL }
    expect(await again.controller.resume(h.session, h.tokens)).toBe(true)
    expect(h.markers.values.pausedFor).toBeNull()
    expect(again.controller.latestStatus().state).not.toBe('paused')
  })

  it('ignores a pause for an older protocol', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.pausedFor = 0
    const again = await harness({ ps: h.ps, markers: h.markers })
    expect(await again.controller.resume(h.session, h.tokens)).toBe(true)
  })

  it('says sync is stuck when it cannot start', async () => {
    const h = await harness()
    await enabled(h)
    const again = await harness({ ps: h.ps, markers: h.markers })
    h.ps.failConnect = new Error('no network stack')
    await expect(again.controller.resume(h.session, h.tokens)).rejects.toThrow('no network stack')
    expect(again.controller.latestStatus()).toMatchObject({
      state: 'stuck',
      message: 'sync could not start: no network stack',
    })
  })

  it('keeps sync off while a rebuild left a resync needed', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.needsResync = true
    const again = await harness({ ps: h.ps, markers: h.markers })
    expect(await again.controller.resume(h.session, h.tokens)).toBe(false)
    expect(again.controller.latestStatus().message).toMatch(/^RESYNC_NEEDED/)
  })
})

describe('another tab syncing', () => {
  async function relaunched(h: Harness): Promise<Harness> {
    await enabled(h)
    return harness({ ps: h.ps, markers: h.markers })
  }

  it('stands by at launch without connecting, and says another tab syncs', async () => {
    const h = await relaunched(await harness())
    await h.controller.standBy()
    expect(await h.controller.resume(h.session, h.tokens)).toBe(true)
    expect(h.ps.connected).toBe(false)
    expect(h.controller.latestStatus().state).toBe('elsewhere')
  })

  it('takes over again: connects and watches the status', async () => {
    const h = await relaunched(await harness())
    await h.controller.standBy()
    await h.controller.resume(h.session, h.tokens)
    await h.controller.takeOver()
    expect(h.ps.connected).toBe(true)
    h.ps.setStatus({ connected: true })
    await vi.waitFor(() => expect(h.controller.latestStatus().state).toBe('online'))
  })

  it('lets go of a connected sync', async () => {
    const h = await relaunched(await harness())
    await h.controller.resume(h.session, h.tokens)
    await h.controller.standBy()
    expect(h.ps.connected).toBe(false)
    expect(h.controller.latestStatus().state).toBe('elsewhere')
  })

  it('says "connecting" while a connect waits, and stands by out of it', async () => {
    const h = await relaunched(await harness())
    h.ps.holdConnect = true
    const resumed = h.controller.resume(h.session, h.tokens)
    await vi.waitFor(() => expect(h.controller.latestStatus().state).toBe('connecting'))
    await h.controller.standBy()
    await resumed
    expect(h.ps.connected).toBe(false)
    expect(h.controller.latestStatus().state).toBe('elsewhere')
  })

  it('does not connect on taking over when sync is off here', async () => {
    const h = await harness()
    await h.controller.standBy()
    await h.controller.takeOver()
    expect(h.ps.connects).toBe(0)
    expect(h.controller.latestStatus().state).toBe('off')
  })
})

describe('the connector’s pause', () => {
  it('is passed on and remembered', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w')
    h.server.uploadStatus = 426
    await expect(h.ps.connector!.uploadData(h.ps.db)).rejects.toBeInstanceOf(ApiError)
    await new Promise((r) => setTimeout(r, 0))
    expect(h.markers.values.pausedFor).toBe(PROTOCOL)
    expect(h.ps.connected).toBe(false)
    expect(h.controller.latestStatus().state).toBe('paused')
    h.controller.clearPause()
    expect(h.markers.values.pausedFor).toBeNull()
  })
})

describe('sign-out', () => {
  it('is refused with changes waiting unless forced', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w')
    await expect(h.controller.disable(false)).rejects.toThrow('PENDING:1')
    expect(await installed(h)).toBe(true)
  })

  it('forced, keeps every waiting change as a rejection and forgets the server', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w')
    await h.controller.disable(true)
    expect(await installed(h)).toBe(false)
    expect(queue(h)).toEqual([])
    const [kept] = await listRejections(h.ps.sql, false)
    expect(kept).toMatchObject({ rowId: 'w', code: 0, reason: 'not uploaded before signing out' })
    expect(count(h, 'workspaces')).toBe(1)
    expect(h.markers.values.enabledFor).toBeNull()
    expect(h.controller.latestStatus().state).toBe('off')
  })

  it('forgets the task numbers, which belong to the account, and queues nothing for it', async () => {
    const h = await harness()
    await enabled(h)
    numberedTask(h)
    await h.controller.disable(true)
    expect(taskNumber(h)).toBeNull()
    expect(queue(h)).toEqual([])
    expect(count(h, 'tasks')).toBe(1)
  })

  it('needs no force with an empty queue, and clears a needed resync', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.needsResync = true
    await h.controller.disable(false)
    expect(h.markers.values.needsResync).toBe(false)
  })
})

describe('resync from the server', () => {
  it('is refused when sync is off, and with changes waiting unless forced', async () => {
    const off = await harness()
    await expect(off.controller.reset(false)).rejects.toThrow('sync is not on')
    const h = await harness()
    await enabled(h)
    workspace(h, 'w')
    await expect(h.controller.reset(false)).rejects.toThrow('PENDING:1')
  })

  it('forced, queues a waiting insert again and keeps a waiting edit', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'new')
    // an edit of a row the server already has (inserted before sync)
    h.ps.raw.exec('DROP TRIGGER sync_crud_workspaces_insert')
    workspace(h, 'old')
    await h.ps.db.writeTransaction(async (tx) => {
      const { installTriggers } = await import('./triggers')
      await installTriggers(tx, h.ps.columns)
    })
    h.ps.raw.exec("UPDATE workspaces SET name = 'edited' WHERE id = 'old'")

    await h.controller.reset(true)

    expect(await installed(h)).toBe(true)
    expect(count(h, 'workspaces')).toBe(2)
    const backfilled = h.ps.raw.prepare('SELECT id, metadata FROM powersync_crud').all()
    expect(backfilled).toEqual([{ id: 'new', metadata: 'backfill' }])
    const kept = await listRejections(h.ps.sql, false)
    expect(kept.map((r) => [r.rowId, r.op])).toEqual([['old', 'PATCH']])
    expect(h.ps.connected).toBe(true)
  })

  it('forced, keeps a waiting insert whose row is gone, and nothing for one deleted here', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'gone')
    workspace(h, 'both')
    h.ps.raw.exec("DELETE FROM workspaces WHERE id = 'both'")
    // `gone` disappears without a queued delete, as a withdrawal leaves it
    h.ps.raw.exec('DROP TRIGGER sync_crud_workspaces_delete')
    h.ps.raw.exec("DELETE FROM workspaces WHERE id = 'gone'")

    await h.controller.reset(true)

    const kept = await listRejections(h.ps.sql, false)
    expect(kept.map((r) => [r.rowId, r.reason])).toEqual([['gone', 'not uploaded — kept here']])
  })
})

describe('rebuilding the database', () => {
  it('while signed out, is the plain rebuild', async () => {
    const h = await harness()
    workspace(h, 'w')
    await h.controller.rebuild(false)
    expect(count(h, 'workspaces')).toBe(0)
    expect(await installed(h)).toBe(false)
  })

  it('while signed in, is refused with changes waiting unless forced', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w')
    await expect(h.controller.rebuild(false)).rejects.toThrow('PENDING:1')
    expect(count(h, 'workspaces')).toBe(1)
  })

  it('forced while signed in: keeps the changes, forgets the server, stays on', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w', 'Kept')
    await h.controller.rebuild(true)
    expect(count(h, 'workspaces')).toBe(0)
    expect(queue(h)).toEqual([])
    expect(await installed(h)).toBe(true)
    const [kept] = await listRejections(h.ps.sql, false)
    expect(kept.reason).toBe('discarded when rebuilding the database')
    expect(JSON.parse(kept.localRow!)).toMatchObject({ name: 'Kept' })
    expect(h.ps.connected).toBe(true)
  })

  it('clears a needed resync and connects', async () => {
    const h = await harness()
    await enabled(h)
    await h.controller.disable(false)
    await enabled(h)
    h.markers.values.needsResync = true
    await h.controller.rebuild(false)
    expect(h.markers.values.needsResync).toBe(false)
    expect(h.ps.connected).toBe(true)
  })
})

describe('an account switch', () => {
  const other: SyncSession = { subject: 'user-2', apiUrl: 'https://api.example' }

  it('preparing for another account stops the previous account’s sync', async () => {
    const h = await harness()
    await enabled(h)
    const prepared = await h.controller.prepare(other, h.tokens)
    expect(prepared).toMatchObject({ alreadyEnabled: true, switchedFrom: 'user-1' })
    expect(h.ps.connected).toBe(false)
    expect(h.controller.latestStatus()).toMatchObject({ state: 'switched', message: 'user-1' })
  })

  it('preparing for the same account leaves sync running', async () => {
    const h = await harness()
    await enabled(h)
    await h.controller.prepare(h.session, h.tokens)
    expect(h.ps.connected).toBe(true)
  })

  it('refuses to connect or upload another account’s sync', async () => {
    const h = await harness()
    await enabled(h)
    await expect(h.controller.enable(other, h.tokens, 'connect')).rejects.toThrow(/^SWITCHED/)
    await expect(h.controller.enable(other, h.tokens, 'upload')).rejects.toThrow(/^SWITCHED/)
  })

  it('discarding signs the previous account out first, keeping its waiting changes', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'theirs')
    await h.controller.enable(other, h.tokens, 'discard')
    expect(count(h, 'workspaces')).toBe(0)
    expect(queue(h)).toEqual([])
    expect((await listRejections(h.ps.sql, false)).map((r) => r.rowId)).toEqual(['theirs'])
    expect(h.markers.values.enabledFor).toBe('user-2')
  })

  it('after a cancelled switch, a relaunch asks instead of connecting', async () => {
    const h = await harness()
    await enabled(h)
    const again = await harness({ ps: h.ps, markers: h.markers })
    expect(await again.controller.resume(other, h.tokens)).toBe(false)
    expect(again.controller.latestStatus().state).toBe('switched')
  })

  it('a device from before the marker adopts the signed-in account', async () => {
    const h = await harness()
    await enabled(h)
    h.markers.values.enabledFor = null
    const again = await harness({ ps: h.ps, markers: h.markers })
    expect(await again.controller.resume(other, h.tokens)).toBe(true)
    expect(h.markers.values.enabledFor).toBe('user-2')
  })

  it('upload and merge dismisses the kept changes it uploads after all', async () => {
    const h = await harness()
    await enabled(h)
    workspace(h, 'w')
    await h.controller.disable(true)
    await h.controller.enable(h.session, h.tokens, 'upload')
    expect(await listRejections(h.ps.sql, false)).toEqual([])
    expect(await listRejections(h.ps.sql, true)).toHaveLength(1)
  })
})

describe('the first sync', () => {
  it('is pending only while sync is on and no full checkpoint has landed', async () => {
    const h = await harness()
    expect(await h.controller.firstSyncPending()).toBe(false)
    await enabled(h)
    expect(await h.controller.firstSyncPending()).toBe(true)
    h.ps.markSynced()
    expect(await h.controller.firstSyncPending()).toBe(false)
    h.markers.values.needsResync = true
    expect(await h.controller.firstSyncPending()).toBe(true)
  })
})

describe('the published status', () => {
  it('starts off, and publishes an unchanged view once', async () => {
    const h = await harness()
    expect(h.controller.latestStatus().state).toBe('off')
    await enabled(h)
    h.ps.setStatus({ connected: true })
    h.ps.setStatus({ connected: true })
    await new Promise((r) => setTimeout(r, 0))
    const online = h.views.filter((v) => v.state === 'online')
    expect(online).toHaveLength(1)
  })
})

describe('the sync details', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('say sync is off, with the markers and no stream, before sign-in', async () => {
    const h = await harness()
    h.markers.values.pausedFor = 3
    const d = await h.controller.diagnostics()
    expect(d).toMatchObject({
      platform: 'web',
      connected: false,
      subject: null,
      pausedForProtocol: 3,
      protocol: PROTOCOL,
      needsResync: false,
      deviceId: 'device-1',
      apiUrl: null,
      stream: null,
      queue: { total: 0, entries: [] },
      logDir: null,
    })
  })

  it('show the stream, the account, the address and the queue once connected', async () => {
    const h = await harness()
    await enabled(h)
    h.ps.setStatus({ connected: true })
    workspace(h, 'w', 'New')
    await tick()
    const d = await h.controller.diagnostics()
    expect(d.connected).toBe(true)
    expect(d.subject).toBe('user-1')
    expect(d.enabledFor).toBe('user-1')
    expect(d.apiUrl).toBe('https://api.example')
    expect(d.stream).toMatchObject({ connected: true, downloadError: null, uploadError: null })
    expect(d.queue.total).toBe(1)
    expect(d.queue.entries[0]).toMatchObject({ op: 'PUT', table: 'workspaces', rowId: 'w' })
    expect(d.queue.entries[0].data).toMatchObject({ name: 'New' })
  })

  it('keep the time an error first showed while it lasts', async () => {
    let now = Date.parse('2026-10-21T10:00:00.000Z')
    const h = await harness()
    ;(h.controller as unknown as { platform: { now: () => number } }).platform.now = () => now
    await enabled(h)
    h.ps.setStatus({ connected: false, downloadError: new TypeError('Failed to fetch') })
    await tick()
    now += 60_000
    h.ps.setStatus({ downloadError: new Error('bad checkpoint') })
    await tick()
    const d = await h.controller.diagnostics()
    expect(d.stream?.downloadError).toEqual({
      message: 'bad checkpoint',
      kind: 'persistent',
      since: '2026-10-21T10:00:00.000Z',
    })
    expect(d.stream?.observedAt).toBe('2026-10-21T10:01:00.000Z')
  })

  it('drop the stream once sync is signed out here', async () => {
    const h = await harness()
    await enabled(h)
    h.ps.setStatus({ connected: true })
    await tick()
    await h.controller.disable(true)
    const d = await h.controller.diagnostics()
    expect(d.connected).toBe(false)
    expect(d.stream).toBeNull()
  })
})
