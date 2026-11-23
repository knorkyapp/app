import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { settingKey } from '@/config/app'
import { PlanLimitError } from '@/capabilities/planLimitError'
import type { Rejection } from '@/sync/rejections'
import type { Project, Task, Workspace } from '@/domain/types'
import type { ImportPreview } from '@/utils/importPreview'
import { sameLimits, usePlanStore } from './plan'
import { useAccountStore } from './account'
import { useWorkspacesStore } from './workspaces'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { useTimerStore } from './timer'
import { useSyncStore } from './sync'
import { useEntriesStore } from './entries'
import { useTaskLinksStore } from './taskLinks'
import { useBreaksStore } from './breaks'

// What the server answers for GET /account, changed per test.
let served: unknown = null
vi.mock('@/integrations/accountApi', () => ({
  accountApi: async () => ({
    send: async () => {
      // a function: the answer arrives when the test says so
      const reply = typeof served === 'function' ? await (served as () => unknown)() : served
      if (reply instanceof Error) throw reply
      return JSON.stringify(reply)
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
type TestLimits = { [K in keyof typeof FREE]: number | null }
const answer = (limits: TestLimits) => ({
  capabilities: { version: 1, label: 'Free', limits, features: [] },
  upgradeUrl: 'https://example.com/upgrade',
})

function signIn(): void {
  useAccountStore().account = { endpoint: 'e', subject: 'u1', email: null, name: null }
}

function planRefusal(over: Partial<Rejection> = {}): Rejection {
  return {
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
    ...over,
  }
}

/** Swaps the sync store's restore for a spy; `restoreOne` sees each id. */
function spyOnRestores() {
  const sync = useSyncStore()
  const restoreOne = vi.fn<(id: number) => Promise<void>>(async () => {})
  const restoreMany = vi.fn(async <T>(run: (one: (id: number) => Promise<void>) => Promise<T>) =>
    run(restoreOne),
  )
  sync.restoreMany = restoreMany as typeof sync.restoreMany
  return { sync, restoreOne, restoreMany }
}

interface FreeWorld {
  older: Workspace
  newer: Workspace
  editable: Project
  readOnly: Project
  editableTask: Task
  readOnlyTask: Task
}

/**
 * A Free account with two workspaces a day apart: the older one, its
 * project and task stay editable; the newer one, its project and task are
 * read-only. Built before the plan is known, as data synced from elsewhere.
 */
async function freeWorld(): Promise<FreeWorld> {
  signIn()
  const workspaces = useWorkspacesStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  // a day apart: created in the same millisecond, the random ids would decide
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  const older = (await workspaces.create({ name: 'Old', color: '#ff0000' }))!
  vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
  const newer = (await workspaces.create({ name: 'New', color: '#00ff00' }))!
  vi.useRealTimers()
  const editable = await projects.create({
    name: 'In the older one',
    color: '#0000ff',
    clientId: null,
    workspaceId: older.id,
  })
  const readOnly = await projects.create({
    name: 'In the newer one',
    color: '#0000ff',
    clientId: null,
    workspaceId: newer.id,
  })
  const editableTask = await tasks.create({ projectId: editable.id, title: 'Editable' })
  const readOnlyTask = await tasks.create({ projectId: readOnly.id, title: 'Read-only' })

  served = answer(FREE)
  const plan = usePlanStore()
  await plan.check()
  await plan.refreshItems()
  return { older, newer, editable, readOnly, editableTask, readOnlyTask }
}

describe('planStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    kept.clear()
    served = null
  })
  afterEach(() => vi.useRealTimers())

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
    await plan.refreshItems()
    await workspaces.create({ name: 'One', color: '#ff0000' })

    await expect(workspaces.create({ name: 'Two', color: '#00ff00' })).rejects.toBeInstanceOf(
      PlanLimitError,
    )
    expect(plan.upgradeFor).toBe('workspace')
    await workspaces.loadAll()
    expect(workspaces.allItems).toHaveLength(1)
    expect(workspaces.error).toBeNull() // the window explains it, not an error line
  })

  it('opens the AI chat only for an account whose plan lists it', async () => {
    const plan = usePlanStore()
    expect(plan.aiChat).toBe(true) // signed out: nothing is limited
    signIn()
    served = answer(FREE)
    await plan.check()
    expect(plan.aiChat).toBe(false)
    expect(plan.has('ai-chat')).toBe(false)
    served = {
      ...answer(PLUS),
      capabilities: { ...answer(PLUS).capabilities, features: ['ai-chat'] },
    }
    await plan.check()
    expect(plan.aiChat).toBe(true)
    expect(plan.has('client-share')).toBe(false)
  })

  it('makes nothing read-only before the lists are read', async () => {
    const { readOnlyTask } = await freeWorld()
    // a fresh app: the answer is kept, the lists are not read yet
    setActivePinia(createPinia())
    signIn()
    const plan = usePlanStore()
    plan.cached = { subject: 'u1', answer: answer(FREE) as never }
    expect(plan.limited).toBe(false)
    expect(plan.taskEditable(readOnlyTask)).toBe(true)
    await plan.refreshItems()
    expect(plan.limited).toBe(true)
    expect(plan.taskEditable(readOnlyTask)).toBe(false)
  })

  it("does not start a read-only task's timer", async () => {
    const { readOnlyTask, editableTask } = await freeWorld()
    const plan = usePlanStore()
    await expect(useTimerStore().start(readOnlyTask.id, '')).rejects.toBeInstanceOf(PlanLimitError)
    expect(plan.upgradeFor).toBe('read-only')
    expect(plan.taskEditable(readOnlyTask)).toBe(false)
    expect(plan.taskEditable(editableTask)).toBe(true)
  })

  it('refuses every other write to a read-only task', async () => {
    const { readOnlyTask, readOnly, editableTask } = await freeWorld()
    const tasks = useTasksStore()
    const links = useTaskLinksStore()
    const entries = useEntriesStore()
    const repo = await getRepository()
    const entry = await repo.createEntry({
      taskId: readOnlyTask.id,
      startTime: '2026-11-09T09:00:00.000Z',
      endTime: '2026-11-09T10:00:00.000Z',
    })
    const link = {
      source: 'github' as const,
      externalId: '1',
      identifier: 'app#1',
      url: 'https://github.com/a/app/issues/1',
      title: 'Issue',
    }
    const range = { from: '2026-11-09T00:00:00.000Z', to: '2026-11-10T00:00:00.000Z' }
    const refused = [
      // the read-only task moves down a place; one left where it was is no write
      () => tasks.reorder([editableTask.id, readOnlyTask.id]),
      () => tasks.ungroup(readOnlyTask.id),
      () => links.link(readOnlyTask.id, link),
      () => links.createFromIssue({ projectId: readOnly.id, title: 'From an issue' }, link),
      () =>
        entries.update(
          entry.id,
          // as the history page sends it: the task it is on in both
          { ...entry, note: 'changed', taskId: readOnlyTask.id },
          { ...entry, taskId: readOnlyTask.id },
          range,
        ),
    ]
    for (const [i, write] of refused.entries()) {
      await expect(write(), `write ${i}`).rejects.toBeInstanceOf(PlanLimitError)
    }
  })

  it("refuses a read-only client's default project before it exists", async () => {
    signIn()
    const workspaces = useWorkspacesStore()
    const clients = useClientsStore()
    const older = (await workspaces.create({ name: 'Old', color: '#ff0000' }))!
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    await clients.create({ name: 'First', workspaceId: older.id, color: '#112233' })
    vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
    const second = await clients.create({
      name: 'Second',
      workspaceId: older.id,
      color: '#112233',
    })
    vi.useRealTimers()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    await plan.refreshItems()

    await expect(
      useProjectsStore().ensureDefault({ clientId: second.id, name: 'No project' }),
    ).rejects.toBeInstanceOf(PlanLimitError)
  })

  it('still lets a read-only workspace leave or join the daily total', async () => {
    const { newer } = await freeWorld()
    const workspaces = useWorkspacesStore()
    await workspaces.update({ ...newer, inDailyTotal: !newer.inDailyTotal }, newer)
    await expect(workspaces.update({ ...newer, name: 'Renamed' }, newer)).rejects.toBeInstanceOf(
      PlanLimitError,
    )
  })

  it('says read-only, not the limit, when the parent is what is read-only', async () => {
    const { newer } = await freeWorld()
    served = answer({ workspaces: 1, clients: 5, projects: 5, tasks: null })
    const plan = usePlanStore()
    await plan.check()
    await expect(
      useClientsStore().create({ name: 'Acme', workspaceId: newer.id, color: '#112233' }),
    ).rejects.toBeInstanceOf(PlanLimitError)
    expect(plan.upgradeFor).toBe('read-only')
  })

  it('holds tasks to a task limit', async () => {
    const { editable } = await freeWorld()
    served = answer({ ...FREE, tasks: 2 })
    const plan = usePlanStore()
    await plan.check()
    await expect(
      useTasksStore().create({ projectId: editable.id, title: 'Third' }),
    ).rejects.toBeInstanceOf(PlanLimitError)
    expect(plan.upgradeFor).toBe('task')
  })

  it('counts a task made from an issue against the task limit', async () => {
    const { editable } = await freeWorld()
    served = answer({ ...FREE, tasks: 3 })
    const plan = usePlanStore()
    await plan.check()
    const issue = {
      source: 'github' as const,
      externalId: '1',
      identifier: 'app#1',
      url: 'https://github.com/a/app/issues/1',
      title: 'Issue',
    }
    await useTaskLinksStore().createFromIssue({ projectId: editable.id, title: 'Third' }, issue)
    await expect(
      useTasksStore().create({ projectId: editable.id, title: 'Fourth' }),
    ).rejects.toBeInstanceOf(PlanLimitError)
    expect(plan.upgradeFor).toBe('task')
  })

  it('limits no tasks before the task list is read', async () => {
    const { editable } = await freeWorld()
    setActivePinia(createPinia()) // a fresh app: the answer is kept, the tasks are not read yet
    signIn()
    const plan = usePlanStore()
    plan.cached = { subject: 'u1', answer: answer({ ...FREE, tasks: 2 }) as never }
    await Promise.all([
      useWorkspacesStore().loadAll(),
      useClientsStore().loadAll(),
      useProjectsStore().loadAll(),
    ])
    expect(plan.limited).toBe(false)
    expect(() => plan.guardCreate('task', { projectId: editable.id })).not.toThrow()
  })

  describe('an import', () => {
    const preview = (over: Partial<ImportPreview> & { workspaceId: string }): ImportPreview => ({
      newClients: 0,
      newProjects: 0,
      newTasks: 0,
      existingClientIds: [],
      existingProjectIds: [],
      ...over,
    })

    it('is refused when what it adds goes past a limit', async () => {
      const { older } = await freeWorld()
      const plan = usePlanStore()
      expect(() =>
        plan.guardImport(preview({ workspaceId: older.id, newClients: 1, newProjects: 6 })),
      ).toThrow(PlanLimitError)
      expect(plan.upgradeFor).toBe('project')
    })

    it('is refused into a read-only workspace or project', async () => {
      const { older, newer, readOnly } = await freeWorld()
      const plan = usePlanStore()
      expect(() => plan.guardImport(preview({ workspaceId: newer.id }))).toThrow(PlanLimitError)
      expect(plan.upgradeFor).toBe('read-only')
      plan.closeUpgrade()
      expect(() =>
        plan.guardImport(preview({ workspaceId: older.id, existingProjectIds: [readOnly.id] })),
      ).toThrow(PlanLimitError)
      expect(plan.upgradeFor).toBe('read-only')
    })

    it('goes ahead when it fits, also on an account already over another limit', async () => {
      const { older, editable } = await freeWorld() // two workspaces on Free
      const plan = usePlanStore()
      expect(() =>
        plan.guardImport(
          preview({ workspaceId: older.id, newClients: 1, existingProjectIds: [editable.id] }),
        ),
      ).not.toThrow()
      served = answer(PLUS)
      await plan.check()
      expect(() =>
        plan.guardImport(preview({ workspaceId: older.id, newClients: 5, newProjects: 50 })),
      ).not.toThrow()
      expect(plan.upgradeFor).toBeNull()
    })
  })

  it('resumes the tasks after a break, except one the plan made read-only', async () => {
    signIn()
    const { editableTask, readOnlyTask } = await freeWorld()
    // the break began while the plan still had room
    served = answer(PLUS)
    const plan = usePlanStore()
    await plan.check()
    const timer = useTimerStore()
    await timer.start(readOnlyTask.id, '')
    await timer.startAlongside(editableTask.id, '')
    const breaks = useBreaksStore()
    await breaks.start()

    served = answer(FREE)
    await plan.check()
    await breaks.end({ resume: true })

    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([editableTask.id])
    expect(breaks.error).toBeNull()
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
    expect(kept.get(settingKey('plan.blockedUpload'))).toBeNull()
  })

  it('opens the over-limit window again after a relaunch', async () => {
    signIn()
    const workspaces = useWorkspacesStore()
    await workspaces.create({ name: 'One', color: '#ff0000' })
    await workspaces.create({ name: 'Two', color: '#00ff00' })
    served = answer(FREE)
    expect(await usePlanStore().fitsBeforeUpload(async () => {})).toBe(false)

    setActivePinia(createPinia()) // the relaunch: the window's state is gone, the setting is not
    signIn()
    const turnOnSync = vi.fn(async () => {})
    useAccountStore().turnOnSync = turnOnSync
    await usePlanStore().init()
    expect(turnOnSync).toHaveBeenCalledOnce()
  })

  it('keeps the window open when the upload after an upgrade fails', async () => {
    signIn()
    const workspaces = useWorkspacesStore()
    await workspaces.create({ name: 'One', color: '#ff0000' })
    await workspaces.create({ name: 'Two', color: '#00ff00' })
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.fitsBeforeUpload(async () => {
      throw new Error('offline')
    })

    served = answer(PLUS)
    await expect(plan.retryBlockedUpload()).rejects.toThrow('offline')
    expect(plan.blockedUpload?.kinds).toEqual(['workspace'])
  })

  it('keeps the last answer when the server cannot be reached', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    await plan.refreshItems()
    served = new Error('offline')
    await plan.check()
    expect(plan.limited).toBe(true)
  })

  it('treats an answer it cannot read as no limits', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    await plan.refreshItems()
    served = { capabilities: { version: 2 } }
    await plan.check()
    expect(plan.limited).toBe(false)
  })

  it('puts back the changes refused for the plan once the plan has room, re-reading once', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    const { sync, restoreOne, restoreMany } = spyOnRestores()
    sync.rejections = [planRefusal({ id: 7, rowId: 'c2' }), planRefusal({ id: 8, rowId: 'c3' })]

    served = answer(PLUS)
    await plan.check()
    await vi.waitFor(() => expect(restoreOne).toHaveBeenCalledTimes(2))
    expect(restoreOne.mock.calls.map(([id]) => id).sort()).toEqual([7, 8])
    expect(restoreMany).toHaveBeenCalledOnce()
  })

  it('puts nothing back on signing out, nor on an answer that did not change', async () => {
    signIn()
    served = answer(FREE)
    const plan = usePlanStore()
    await plan.check()
    const { sync, restoreMany } = spyOnRestores()
    sync.rejections = [planRefusal()]

    await plan.check() // the same Free plan again
    useAccountStore().account = null // signed out: no limits, but no upgrade either
    await new Promise((r) => setTimeout(r, 0))
    expect(plan.limited).toBe(false)
    expect(restoreMany).not.toHaveBeenCalled()
  })
})

describe('planStore, answers that arrive late or not at all', () => {
  const CACHE = settingKey('plan.account')
  const BLOCKED = settingKey('plan.blockedUpload')

  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    kept.clear()
    served = null
  })

  /** Each GET /account waits until the test answers it, in any order. */
  function heldAnswers() {
    const replies: Array<(v: unknown) => void> = []
    served = () => new Promise((resolve) => replies.push(resolve))
    return replies
  }

  async function overTheLimit() {
    signIn()
    const workspaces = useWorkspacesStore()
    await workspaces.create({ name: 'One', color: '#ff0000' })
    await workspaces.create({ name: 'Two', color: '#00ff00' })
  }

  it('keeps the newer answer when an older one arrives after it', async () => {
    signIn()
    const plan = usePlanStore()
    const replies = heldAnswers()
    const older = plan.check()
    const newer = plan.check()
    await vi.waitFor(() => expect(replies).toHaveLength(2))

    replies[1](answer(PLUS))
    await newer
    expect(plan.checking).toBe(false)
    replies[0](answer(FREE))
    await older

    expect(plan.limits).toEqual(PLUS)
    expect(
      (kept.get(CACHE) as { answer: { capabilities: { limits: unknown } } }).answer.capabilities
        .limits,
    ).toEqual(PLUS)
  })

  it('is checking until the newest check has its answer', async () => {
    signIn()
    const plan = usePlanStore()
    const replies = heldAnswers()
    const older = plan.check()
    const newer = plan.check()
    await vi.waitFor(() => expect(replies).toHaveLength(2))

    replies[0](answer(FREE))
    await new Promise((r) => setTimeout(r, 20)) // the older request is done
    expect(plan.checking).toBe(true)
    replies[1](answer(PLUS))
    // the older check waits for the newer one and reports its answer
    expect((await older)?.capabilities.limits).toEqual(PLUS)
    await newer
    expect(plan.checking).toBe(false)
    expect(plan.limits).toEqual(PLUS)
  })

  it('does not keep an answer for an account that signed out while it was asked', async () => {
    signIn()
    const plan = usePlanStore()
    const replies = heldAnswers()
    const asked = plan.check()
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    useAccountStore().account = { endpoint: 'e', subject: 'u2', email: null, name: null }

    replies[0](answer(FREE))
    await asked

    expect(plan.cached).toBeNull()
    expect(kept.get(CACHE)).toBeUndefined()
  })

  it('does not let the kept answer replace one a check already brought', async () => {
    signIn()
    served = answer(PLUS)
    const plan = usePlanStore()
    await plan.check()
    // what init reads was written before that answer: a launch reads it late
    kept.set(CACHE, { subject: 'u1', answer: answer(FREE) })
    served = new Error('offline')

    await plan.init()

    expect(plan.limits).toEqual(PLUS)
  })

  it('ignores a kept answer it cannot read', async () => {
    kept.set(CACHE, { subject: 'u1', answer: { capabilities: { version: 1 } } })
    signIn()
    served = new Error('offline')
    const plan = usePlanStore()

    await plan.init()

    expect(plan.cached).toBeNull()
    expect(plan.limits).toEqual({ workspaces: null, clients: null, projects: null, tasks: null })
  })

  describe('a check that starts while the first upload is asking', () => {
    it('holds the upload over the limit by the newer answer', async () => {
      await overTheLimit()
      const plan = usePlanStore()
      const replies = heldAnswers()
      const fits = plan.fitsBeforeUpload(async () => {})
      await vi.waitFor(() => expect(replies).toHaveLength(1))
      const again = plan.check() // "Check again" in Settings
      await vi.waitFor(() => expect(replies).toHaveLength(2))

      replies[0](answer(FREE)) // the older answer arrives first
      await new Promise((r) => setTimeout(r, 20)) // long enough for the upload to go ahead
      replies[1](answer(FREE))
      await again

      expect(await fits).toBe(false)
      expect(plan.blockedUpload?.kinds).toEqual(['workspace'])
    })

    it('holds it as unread when the newer request fails', async () => {
      await overTheLimit()
      const plan = usePlanStore()
      const replies = heldAnswers()
      const fits = plan.fitsBeforeUpload(async () => {})
      await vi.waitFor(() => expect(replies).toHaveLength(1))
      const again = plan.check()
      await vi.waitFor(() => expect(replies).toHaveLength(2))

      replies[0](answer(FREE))
      await new Promise((r) => setTimeout(r, 20)) // long enough for the upload to go ahead
      replies[1](new Error('offline'))
      await again

      expect(await fits).toBe(false)
      expect(plan.blockedUpload?.kinds).toEqual([])
    })
  })

  it('holds back a first upload while the plan cannot be read', async () => {
    await overTheLimit()
    served = new Error('offline')
    const plan = usePlanStore()
    const resume = vi.fn(async () => {})

    expect(await plan.fitsBeforeUpload(resume)).toBe(false)
    expect(plan.blockedUpload?.kinds).toEqual([])
    expect(kept.get(BLOCKED)).toEqual({ subject: 'u1' })

    expect(await plan.retryBlockedUpload()).toBe(false) // still offline
    expect(plan.blockedUpload?.kinds).toEqual([])

    served = answer(FREE) // readable now, and over the limit
    expect(await plan.retryBlockedUpload()).toBe(false)
    expect(plan.blockedUpload?.kinds).toEqual(['workspace'])

    served = answer(PLUS)
    expect(await plan.retryBlockedUpload()).toBe(true)
    expect(resume).toHaveBeenCalledOnce()
  })

  it('uploads when the plan cannot be read but an answer is kept that allows it', async () => {
    signIn()
    served = answer(PLUS)
    const plan = usePlanStore()
    await plan.check()
    await overTheLimit()
    served = new Error('offline')
    expect(await plan.fitsBeforeUpload(async () => {})).toBe(true)
  })

  it('uploads when the server answers in a format this build does not read', async () => {
    await overTheLimit()
    served = { capabilities: { version: 2 } }
    expect(await usePlanStore().fitsBeforeUpload(async () => {})).toBe(true)
  })

  it('forgets a held-back upload once another account is signed in', async () => {
    await overTheLimit()
    served = answer(FREE)
    const plan = usePlanStore()
    expect(await plan.fitsBeforeUpload(async () => {})).toBe(false)

    useAccountStore().account = { endpoint: 'e', subject: 'u2', email: null, name: null }
    await vi.waitFor(() => expect(kept.get(BLOCKED)).toBeNull())
    expect(plan.blockedUpload).toBeNull()
  })
})

describe('sameLimits', () => {
  it('compares by value', () => {
    expect(sameLimits({ ...FREE }, { ...FREE })).toBe(true)
    expect(sameLimits(FREE, { ...FREE, tasks: 5 })).toBe(false)
  })
})
