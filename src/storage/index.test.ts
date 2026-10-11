import { describe, it, expect } from 'vitest'
import { getRepository, isMemoryDemo } from './index'

describe('getRepository', () => {
  it('resolves a working repository (memory adapter outside Tauri)', async () => {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Smoke WS', color: '#654321' })
    const c = await repo.createClient({ workspaceId: ws.id, name: 'Smoke', color: '#123456' })
    expect(c.id).toBeTruthy()
    expect(await repo.listClients()).toHaveLength(1)
  })

  it('returns the same singleton instance on repeated calls', async () => {
    expect(await getRepository()).toBe(await getRepository())
  })

  it('marks the signed-out web repository as the in-memory demo', async () => {
    await getRepository()
    expect(isMemoryDemo()).toBe(true)
  })
})
