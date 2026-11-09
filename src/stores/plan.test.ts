import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { PlanLimitError } from '@/capabilities/planLimitError'
import { usePlanStore } from './plan'
import { useAccountStore } from './account'
import { useWorkspacesStore } from './workspaces'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { useTimerStore } from './timer'
import { useSyncStore } from './sync'

// What the server answers for GET /account, changed per test.
let served: unknown = null
vi.mock('@/integrations/accountApi', () => ({
  accountApi: async () => ({
    send: async () => {
      if (served instanceof Error) throw served
      return JSON.stringify(served)
    },
  }),
}))

const kept = new Map<string, unknown>()
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: {
    get: async (key: string) => kept.get(key) ?? null,
    set: async (key: string, value: unknown) => void kept.set(key, value),
  },
}))

const FREE = { workspaces: 1, clients: 1, projects: 1, tasks: null }
const PLUS = { workspaces: null, clients: null, projects: null, tasks: null }
const answer = (limits: typeof FREE | typeof PLUS) => ({
  capabilities: { version: 1, label: 'Free', limits, features: [] },
  upgradeUrl: 'https://example.com/upgrade',
})

function signIn(): void {
  useAccountStore().account = { endpoint: 'e', subject: 'u1', email: null, name: null }
}

describe('planStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    kept.clear()
    served = null
  })

  it('limits nothing while signed out, whatever the device holds', async () => {
    const workspaces = useWorkspacesStore()
    await workspaces.create({ name: 'One', color: '#ff0000' })
    await workspaces.create({ name: 'Two', color: '#00ff00' })
    const plan = usePlanStore()
    await plan.refreshItems()
    expect(plan.limited).toBe(false)
    expect(() => plan.guardCreate('workspace')).not.toThrow()
  })

  it('stops a second workspace on Free and opens the upgrade window', async () => {
    signIn()
    served = answer(FREE)
    const workspaces = useWorkspacesStore()
    const plan = usePlanStore()
    await plan.check()
    await workspaces.create({ name: 'One', color: '#ff0000' })
    await plan.refreshItems()

    await expect(workspaces.create({ name: 'Two', color: '#00ff00' })).rejects.toBeInstanceOf(
      PlanLimitError,
    )
    expect(plan.upgradeFor).toBe('workspace')
    await workspaces.loadAll()
    expect(workspaces.allItems).toHaveLength(1)
    expect(workspaces.error).toBeNull() // the window explains it, not an error line
  })

  it("does not start a read-only task's timer", async () => {
    signIn()
    const workspaces = useWorkspacesStore()
    const projects = useProjectsStore()
    const tasks = useTasksStore()
    // a day apart: created in the same millisecond, the random ids would decide
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    await workspaces.create({ name: 'Old', color: '#ff0000' })
    vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
    const newer = await workspaces.create({ name: 'New', color: '#00ff00' })
    vi.useRealTimers()
    const project = await projects.create({
      name: 'In the newer one',
      color: '#0000ff',
      clientId: null,
      workspaceId: newer!.id,
    })
    const task = await tasks.create({ projectId: project.id, title: 'Read-only' })
    await tasks.loadAll()

    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    await plan.refreshItems()

    await expect(useTimerStore().start(task.id, '')).rejects.toBeInstanceOf(PlanLimitError)
    expect(plan.upgradeFor).toBe('read-only')
    expect(plan.taskEditable(task)).toBe(false)
  })

  it('holds back a first upload over the limits, and uploads once the plan has room', async () => {
    signIn()
    const workspaces = useWorkspacesStore()
    await workspaces.create({ name: 'One', color: '#ff0000' })
    await workspaces.create({ name: 'Two', color: '#00ff00' })
    served = answer(FREE)
    const plan = usePlanStore()
    const resume = vi.fn(async () => {})

    expect(await plan.fitsBeforeUpload(resume)).toBe(false)
    expect(plan.blockedUpload?.kinds).toEqual(['workspace'])
    expect(await plan.retryBlockedUpload()).toBe(false) // still Free
    expect(resume).not.toHaveBeenCalled()

    served = answer(PLUS)
    expect(await plan.retryBlockedUpload()).toBe(true)
    expect(resume).toHaveBeenCalledOnce()
    expect(plan.blockedUpload).toBeNull()
  })

  it('keeps the last answer when the server cannot be reached', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    served = new Error('offline')
    await plan.check()
    expect(plan.limited).toBe(true)
  })

  it('treats an answer it cannot read as no limits', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    served = { capabilities: { version: 2 } }
    await plan.check()
    expect(plan.limited).toBe(false)
  })

  it('puts back the changes refused for the plan once the plan has room', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    const sync = useSyncStore()
    const restore = vi.fn(async () => {})
    sync.restore = restore
    sync.rejections = [
      {
        id: 7,
        tableName: 'clients',
        rowId: 'c2',
        op: 'PUT',
        data: null,
        localRow: '{}',
        code: 402,
        reason: 'needs a paid plan',
        rejectedAt: '2026-11-09T10:00:00Z',
        dismissedAt: null,
      },
    ]

    served = answer(PLUS)
    await plan.check()
    await vi.waitFor(() => expect(restore).toHaveBeenCalledWith(7))
  })
})
