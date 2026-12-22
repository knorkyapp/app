import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { useUiStore } from '@/stores/ui'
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

  it('reloads the entries and totals once after a toggle, and no task', async () => {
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
    expect(loadAllSpy).not.toHaveBeenCalled() // a timer changes no task
  })

  it('pauses a timer running on another device: the timers are one shared set', async () => {
    const timer = useTimerStore()
    const repo = await getRepository()
    await repo.startTimer(taskId2, '', 'device-b') // started on the desktop
    await timer.init()

    const controls = useTimerControls()
    expect(controls.anyRunning.value).toBe(true)
    await controls.toggle()
    await flushPromises()

    expect(await repo.getRunningEntries()).toEqual([])
    // paused, never "resumed" beside itself: one entry for the task, not two
    const all = await repo.listEntries({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
    })
    expect(all.filter((e) => e.taskId === taskId2)).toHaveLength(1)
  })

  it('names the task running on another device, which is what Pause would stop', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await timer.start(taskId, '') // this device's own paused history
    await timer.stopAll()
    await repo.startTimer(taskId2, '', 'device-b')
    await timer.init()
    await tasks.loadAll()

    expect(useTimerControls().displayId.value).toBe(taskId2)
  })

  // the pill falls back to a task of this device's own: the running one is
  // still there, and only the badge says so
  it('counts a running timer the pill cannot show in the +N badge', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await timer.start(taskId, '')
    await timer.stopAll()
    await repo.setTaskDone(taskId2, true)
    await repo.startTimer(taskId2, '', 'device-b') // done here, still running there
    await timer.init()
    await tasks.loadAll()
    await tasks.loadTotals()

    const controls = useTimerControls()
    expect(controls.displayId.value).toBe(taskId)
    expect(controls.extraCount.value).toBe(1)
  })

  it('resumes the group another device ran, after it is paused anywhere', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await timer.start(taskId, '')
    await timer.stopAll() // this device last ran taskId
    await repo.startTimer(taskId2, '', 'device-b') // the desktop moved on to taskId2
    await timer.init() // what every sync download does: re-read the running set
    await tasks.loadAll()
    expect(timer.lastRunningTaskIds).toEqual([taskId2])

    const controls = useTimerControls()
    await controls.toggle() // pause
    await controls.toggle() // play
    await flushPromises()

    expect((await repo.getRunningEntries()).map((e) => e.taskId)).toEqual([taskId2])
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

  it('a todo is not offered: resume last task skips to-dos', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await timer.start(taskId2, '')
    await timer.stopAll()
    await timer.start(taskId, '')
    await timer.stopAll()
    await flushPromises()
    // the most recent task is a to-do now (an old app left its entries behind)
    await (repo as MemoryRepository).setTaskType(taskId, 'todo')
    await tasks.loadAll()
    await tasks.loadTotals() // lastWorked, as the widget's load does

    const controls = useTimerControls()
    expect(controls.resumeIds.value).toEqual([])
    expect(controls.startId.value).toBe(taskId2)
    await controls.toggle()
    await flushPromises()

    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([taskId2])
  })

  it('previous_is_the_latest_worked_task_not_running', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    await timer.start(taskId, '')
    await timer.stopAll()
    await timer.start(taskId2, '')
    await timer.stopAll()
    await timer.start(taskId2, '') // the newest one runs now
    await flushPromises()
    await tasks.loadAll()
    await tasks.loadTotals()

    const controls = useTimerControls()
    expect(controls.previousId.value).toBe(taskId)
    await controls.startPrevious()
    await flushPromises()
    expect(timer.runningEntries.map((e) => e.taskId)).toContain(taskId)
  })

  it('previous_skips_done_and_running_tasks', async () => {
    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await timer.start(taskId, '')
    await timer.stopAll()
    await timer.start(taskId2, '')
    await flushPromises()
    await repo.setTaskDone(taskId, true)
    await tasks.loadAll()
    await tasks.loadTotals()

    const controls = useTimerControls()
    expect(controls.previousId.value).toBeNull()
    await controls.startPrevious() // nothing to start: no throw, no change
    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([taskId2])
  })
})
