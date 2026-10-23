// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSchemaUpgradeStore } from '@/stores/schemaUpgrade'
import { PROTOCOL } from '../api'
import { openFakeSyncDb } from '../testing/fakeSyncDb'
import { uploadBeforeSchemaRebuild, type UpgradeUploadDeps } from './schemaUpgrade'

type Db = Parameters<typeof uploadBeforeSchemaRebuild>[0]

/** The fake queue, as the PowerSync database and as plain SQL at once. */
async function queuedDb() {
  const db = await openFakeSyncDb()
  db.queue({ op: 'PUT', type: 'workspaces', id: 'w1', data: { name: 'A' } })
  const both = { ...db.database, getAll: db.sql.getAll, execute: db.sql.execute }
  return { db, both: both as unknown as Db }
}

function deps(fetch: typeof globalThis.fetch, apiUrl: string | null = 'https://api.example') {
  const d: UpgradeUploadDeps = {
    apiUrl,
    tokens: { accessToken: async () => 'token' },
    deviceId: 'device-1',
    fetch,
  }
  return d
}

describe('uploading before a schema rebuild', () => {
  it('sends the queue to the sync API with this build’s protocol', async () => {
    setActivePinia(createPinia())
    const { db, both } = await queuedDb()
    const requests: Array<[string, RequestInit | undefined]> = []
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push([String(input), init])
      return new Response(JSON.stringify({ results: [{ status: 'applied' }] }))
    })

    await uploadBeforeSchemaRebuild(both, db.columns, 1, deps(fetch))

    expect(db.queued()).toEqual([])
    expect(requests[0][0]).toBe('https://api.example/sync/upload')
    expect(new Headers(requests[0][1]?.headers).get('x-sync-protocol')).toBe(String(PROTOCOL))
    expect(useSchemaUpgradeStore().hold).toBeNull()
  })

  it('a server that cannot be reached leaves the question to the user, who may keep the changes', async () => {
    setActivePinia(createPinia())
    const { db, both } = await queuedDb()
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const store = useSchemaUpgradeStore()

    const done = uploadBeforeSchemaRebuild(both, db.columns, 1, deps(fetch))
    await vi.waitFor(() => expect(store.hold?.uploading).toBe(false))
    expect(store.hold?.error).toContain('Failed to fetch')
    store.answer('keep')
    await done

    expect(db.queued()).toHaveLength(1)
  })

  it('a stored sign-in that names no sync server cannot upload, and says so', async () => {
    setActivePinia(createPinia())
    const { db, both } = await queuedDb()
    const fetch = vi.fn()
    const store = useSchemaUpgradeStore()

    const done = uploadBeforeSchemaRebuild(both, db.columns, 1, deps(fetch, null))
    await vi.waitFor(() => expect(store.hold?.uploading).toBe(false))
    expect(store.hold?.error).toContain('no sync server')
    store.answer('keep')
    await done

    expect(fetch).not.toHaveBeenCalled()
  })
})
