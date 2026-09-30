import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { useUiStore } from '@/stores/ui'
import { useDeviceStore } from '@/stores/device'
import { useTimerControls } from './useTimerControls'

let taskId: string
let taskId2: string

describe('useTimerControls', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const client = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: client.id,
      workspaceId: 'w1',
    })
    taskId = (await repo.createTask({ projectId: project.id, title: 'Build' })).id
    taskId2 = (await repo.createTask({ projectId: project.id, title: 'Design' })).id
  })

  it('starts the last task when nothing runs', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    await timer.start(taskId, '')
    await timer.stopAll()
    await flushPromises()
    // populate tasks.lookup — same as the widget's onMounted load — so displayId's
    // done-guard can resolve the last task (it treats an unresolved id as done-or-gone)
    await tasks.loadAll()

    const controls = useTimerControls()
    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries).toHaveLength(1)
    expect(timer.runningEntries[0].taskId).toBe(taskId)
  })

  it('stops everything when a timer runs', async () => {
    const timer = useTimerStore()
    await timer.start(taskId, '')
    await flushPromises()

    const controls = useTimerControls()
    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries).toHaveLength(0)
  })

  it('refreshes today totals after a toggle', async () => {
    const controls = useTimerControls()
    await controls.toggle()
    await flushPromises()
    // toggle() with no last task is a no-op, but refresh() must still be safe
    await expect(controls.refresh()).resolves.toBeUndefined()
  })

  it('resumes a parallel set with one toggle and reports the +N badge while paused', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const ui = useUiStore()

    await timer.start(taskId, '')
    await timer.startAlongside(taskId2, '')
    await flushPromises()
    await timer.stopAll()
    await flushPromises()
    await tasks.loadAll() // populate lookup so resumeIds' done-filter can resolve both ids

    const controls = useTimerControls()
    // while paused, the badge reflects the resume set that Play would bring back
    expect(controls.extraCount.value).toBe(1)

    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries.map((e) => e.taskId).sort()).toEqual([taskId, taskId2].sort())
    // `ui.resuming` is flipped true then false synchronously around the awaited
    // resumeTasks() call inside toggle(); by the time toggle() resolves there is
    // no way to observe the true state without racing the composable's own
    // internals, so we assert the settled values instead: resuming has cleared,
    // and the snapshot it held during the resume was the right count.
    expect(ui.resuming).toBe(false)
    expect(ui.resumingExtra).toBe(1)
  })

  it('reloads entries and task data exactly once after a toggle', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const entries = useEntriesStore()

    await timer.start(taskId, '')
    await flushPromises()

    const loadEntriesSpy = vi.spyOn(entries, 'load')
    const loadTotalsSpy = vi.spyOn(tasks, 'loadTotals')
    const loadAllSpy = vi.spyOn(tasks, 'loadAll')

    const controls = useTimerControls()
    await controls.toggle() // a timer is running, so this stops it and refreshes
    await flushPromises()

    expect(loadEntriesSpy).toHaveBeenCalledTimes(1)
    expect(loadTotalsSpy).toHaveBeenCalledTimes(1)
    expect(loadAllSpy).toHaveBeenCalledTimes(1)
  })

  it('starts a timer here when a timer is only running on another device', async () => {
    // stopAll() is owner-only and therefore a no-op for a foreign entry.
    // Deciding "stop vs. start" from ANY running entry would take the stop
    // branch, do nothing, and never reach "start": pressing Play would do
    // nothing at all while a timer ran elsewhere. See anyOwnedRunning in
    // useTimerControls.ts.
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const device = useDeviceStore()
    await device.load()
    const repo = await getRepository()
    // This device's own history: a task it worked and paused. Without it there is
    // nothing here that Play could legitimately start — the only task with any
    // history would be the one running elsewhere, and starting that is the
    // duplicate this composable refuses.
    await timer.start(taskId, '')
    await timer.stopAll()
    await repo.startTimer(taskId2, '', 'device-b') // a foreign timer, already running
    await timer.init()
    await tasks.loadAll()

    const controls = useTimerControls()
    await controls.toggle()
    await flushPromises()

    const mine = timer.runningEntries.filter((e) => e.ownerDeviceId === device.id)
    expect(mine.map((e) => e.taskId)).toEqual([taskId])
    // ...and not by opening a second entry for the task running elsewhere
    const openForForeign = timer.runningEntries.filter((e) => e.taskId === taskId2)
    expect(openForForeign).toHaveLength(1)
    expect(openForForeign[0].ownerDeviceId).toBe('device-b')
  })

  it('names the task Play would start, not a task running on another device', async () => {
    // The widget's title is `displayId`; the click starts `startId`. With only a
    // foreign timer running and a paused task of its own, naming the foreign
    // task beside a Play glyph would mean one click opens an entry for the other
    // task, leaves the title unchanged and flips the button to Pause, which
    // would then stop a task the widget was not naming.
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()

    await timer.start(taskId, '') // this device's own paused history
    await timer.stopAll()
    await repo.startTimer(taskId2, '', 'device-b') // and a foreign timer
    await timer.init()
    await tasks.loadAll()

    const controls = useTimerControls()
    expect(controls.startId.value).toBe(taskId)
    expect(controls.displayId.value).toBe(controls.startId.value)

    const named = controls.displayId.value
    await controls.toggle()
    await flushPromises()

    // what it named is what it started, and what it now offers to pause
    expect(timer.runningEntries.filter((e) => e.taskId === named)).toHaveLength(1)
    expect(controls.displayId.value).toBe(named)
    expect(controls.anyOwnedRunning.value).toBe(true)
  })

  it('does not resume, or offer to start, a task already running on another device', async () => {
    // The resume set means "what THIS device was doing". A laptop that opens
    // while the desktop tracks a task must not believe that task was its own
    // work and "resume" it — that is a second open entry for one task, billed
    // twice, with nothing to close the first (stopAll is owner-only).
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await repo.startTimer(taskId2, '', 'device-b')
    await timer.init()
    await tasks.loadAll()

    const controls = useTimerControls()

    expect(controls.resumeIds.value).not.toContain(taskId2)
    expect(controls.startId.value).not.toBe(taskId2)
    // the widget still SHOWS it — a foreign timer stays visible everywhere
    expect(controls.displayId.value).toBe(taskId2)

    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries.filter((e) => e.taskId === taskId2)).toHaveLength(1)
  })

  it('refuses to resume its own remembered task once another device is tracking it', async () => {
    // Filtering the resume set at its source is not enough on its own. This
    // laptop legitimately worked the task earlier and remembers it as its own
    // resume set; the desktop has since picked the same task up. Play must not
    // "resume" what is already open somewhere — `stopAll` is owner-only, so
    // nothing would close the desktop's entry and the task is billed twice.
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()

    await timer.start(taskId, '')
    await timer.stopAll() // its own history: the resume set is [taskId]
    await repo.startTimer(taskId, '', 'device-b') // the desktop picks it up
    await timer.init()
    await tasks.loadAll()
    expect(timer.lastRunningTaskIds).toEqual([taskId])

    const controls = useTimerControls()
    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries.filter((e) => e.taskId === taskId)).toHaveLength(1)
  })

  it('refuses to start its own last task once another device is tracking it', async () => {
    // The second door. With an empty resume set, toggle() falls through to the
    // single-task fallback, which must apply the same check. Taking it from
    // `displayId`, whose first clause is deliberately the *running* task, would
    // let the duplicate straight back in through a different branch.
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()

    const own = await timer.start(taskId, '')
    await timer.stop(own.id) // stopping one task drops it from the resume set
    expect(timer.lastRunningTaskIds).toEqual([])
    expect(timer.lastTaskId).toBe(taskId)
    await repo.startTimer(taskId, '', 'device-b')
    await timer.init()
    await tasks.loadAll()

    const controls = useTimerControls()
    expect(controls.resumeIds.value).toEqual([])
    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries.filter((e) => e.taskId === taskId)).toHaveLength(1)
  })

  it('reports ownership, not mere running, as what the Pause button acts on', async () => {
    // The transport's glyph, tooltip and enabled state all read this. With
    // only a foreign timer running, `anyRunning` says "Pause" while `toggle()`
    // would start something — a button that lies about what it does.
    const timer = useTimerStore()
    const repo = await getRepository()
    await repo.startTimer(taskId2, '', 'device-b')
    await timer.init()

    const controls = useTimerControls()
    expect(controls.anyRunning.value).toBe(true)
    expect(controls.anyOwnedRunning.value).toBe(false)

    await timer.start(taskId, '')
    expect(controls.anyOwnedRunning.value).toBe(true)
  })

  it('does not resume a task that was marked done in the meantime', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()

    await timer.start(taskId, '')
    await timer.stopAll()
    await flushPromises()

    // the last-touched task is done now — Play must not silently un-complete it
    await repo.setTaskDone(taskId, true)
    await tasks.loadAll()

    const controls = useTimerControls()
    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries).toHaveLength(0)
    expect(tasks.lookup.get(taskId)?.done).toBe(true)
  })
})
