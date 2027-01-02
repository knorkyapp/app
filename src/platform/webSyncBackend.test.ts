// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

const order: string[] = []
const world = { wipeFails: false }
vi.mock('@/auth/flow', () => ({ signOut: async () => void order.push('signed out') }))
vi.mock('@/sync/wipe', () => ({
  wipeData: async () => {
    if (world.wipeFails) throw new Error('disk full')
    order.push('wiped')
  },
}))
vi.mock('@/notes/pendingBodies', () => ({ dropPendingBodies: () => void order.push('dropped') }))
vi.mock('@/sync/web/webRuntime', () => ({
  webRuntime: async () => ({
    tokens: {},
    db: {
      writeTransaction: (fn: (tx: unknown) => Promise<void>) => fn({}),
      disconnectAndClear: async () => void order.push('cleared'),
    },
  }),
}))
vi.mock('./serviceWorker', () => ({
  removeServiceWorker: async () => void order.push('files removed'),
}))

import { createWebSyncBackend } from './webSyncBackend'

beforeEach(() => {
  order.length = 0
  world.wipeFails = false
  vi.stubGlobal('window', { location: { reload: () => order.push('reloaded') } })
})

const config = { endpoint: '', clientId: '', resource: '', apiUrl: '' }

it('signing out drops waiting bodies, and the files kept for use offline', async () => {
  await createWebSyncBackend().signOut(config)
  expect(order).toEqual(['signed out', 'wiped', 'dropped', 'cleared', 'files removed', 'reloaded'])
})

it('keeps them when the data could not be wiped', async () => {
  world.wipeFails = true
  await expect(createWebSyncBackend().signOut(config)).rejects.toThrow('disk full')
  expect(order).toEqual(['signed out'])
})
