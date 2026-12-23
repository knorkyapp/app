import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useFirstSyncGate } from './useFirstSyncGate'

describe('useFirstSyncGate, when the workspaces cannot be read', () => {
  let scope: EffectScope

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    vi.spyOn(useSyncStore(), 'firstSyncPending').mockResolvedValue(false)
    scope = effectScope()
  })
  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function launch(): Promise<void> {
    const gate = scope.run(() => useFirstSyncGate())!
    const opened = gate.openAtLaunch()
    await vi.runAllTimersAsync()
    await opened
  }

  it('tries again by itself, and takes the workspace that is there', async () => {
    const repo = await getRepository()
    const own = await repo.createWorkspace({ name: 'Own', color: '#00ff00' })
    vi.spyOn(useWorkspacesStore(), 'ensureDefault').mockRejectedValueOnce(new Error('busy'))
    await launch()
    expect(useViewStore().selectedWorkspaceId).toBe(own.id)
    expect(await repo.listAllWorkspaces()).toHaveLength(1)
  })

  it('makes none and goes on with the launch when it keeps failing', async () => {
    const repo = await getRepository()
    vi.spyOn(useWorkspacesStore(), 'ensureDefault').mockRejectedValue(new Error('broken'))
    const settings = vi.spyOn(useSettingsStore(), 'loadAccountSettings').mockResolvedValue()
    await launch()
    expect(await repo.listAllWorkspaces()).toHaveLength(0)
    expect(settings).toHaveBeenCalled()
  })
})
