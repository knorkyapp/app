import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useDeviceStore } from '@/stores/device'
import NowPlaying from './NowPlaying.vue'
import { mountAttached, pressEscape, settle } from './ui/dialogTesting'
import { page } from './ui/menuTesting'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: { template: '<div />' } }],
})

let activePinia: ReturnType<typeof createPinia>
let taskId1: string
let taskId2: string
let wrapper: VueWrapper | null = null

function mountIt() {
  return mountAttached(NowPlaying, { global: { plugins: [activePinia, router] } })
}

describe('NowPlaying', () => {
  beforeEach(async () => {
    activePinia = createPinia()
    setActivePinia(activePinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: cust.id,
      workspaceId: 'w1',
    })
    taskId1 = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
    taskId2 = (await repo.createTask({ projectId: p.id, title: 'Beta' })).id
  })

  afterEach(async () => {
    // Stop any running timers so the next test starts clean
    setActivePinia(activePinia)
    const timer = useTimerStore()
    if (timer.runningEntries.length > 0) await timer.stopAll()
    wrapper?.unmount()
    wrapper = null
  })

  it('shows a dot on its edge per task running alongside', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()

    await timer.startAlongside(taskId2, '')
    await flushPromises()

    // one dot for the one task running alongside the shown one
    expect(wrapper.findAll('[data-test="running-dot"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="running-dots"]').attributes('aria-label')).toBe('2 running')
  })

  it('shows no dots with a single timer', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()

    // Only one timer running — no dots
    expect(wrapper.find('[data-test="running-dots"]').exists()).toBe(false)
  })

  it('shows the primary task name when a timer is running', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()

    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Alpha')
  })

  it('jumps to the previous worked task when the running task is marked done', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    // Beta has past history
    await repo.createEntry({
      taskId: taskId2,
      startTime: new Date(Date.now() - 7_200_000).toISOString(),
      endTime: new Date(Date.now() - 3_600_000).toISOString(),
      note: '',
    })
    await tasks.loadAll()
    await tasks.loadTotals() // lastWorked now knows Beta
    await timer.start(taskId1, '') // Alpha running
    await flushPromises()
    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Alpha')

    await repo.setTaskDone(taskId1, true) // complete Alpha
    await tasks.loadAll()
    await flushPromises()
    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Beta') // jumped back
  })

  it('keeps showing the just-started task after an individual stop', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    // Beta sits in recent history
    await repo.createEntry({
      taskId: taskId2,
      startTime: new Date(Date.now() - 60_000).toISOString(),
      endTime: new Date().toISOString(),
      note: '',
    })
    await tasks.loadAll()
    await tasks.loadTotals()

    await timer.start(taskId1, '') // Alpha
    await flushPromises()
    // stop Alpha individually (Tasks-page style) — clears the resume set
    await timer.stop(timer.runningEntries[0].id)
    await flushPromises()

    // should still show Alpha (last started), not jump to Beta
    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Alpha')
  })

  it('removes a task from the widget once it is marked done', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()
    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Alpha')

    // mark the task done
    const repo = await getRepository()
    await repo.setTaskDone(taskId1, true)
    await tasks.loadAll()
    await flushPromises()

    expect(wrapper.find('[data-test="active-task"]').exists()).toBe(false)
    expect(wrapper.find('.no-timer').exists()).toBe(true)
  })

  it('shows the no-timer placeholder when nothing is running and no lastTaskId', async () => {
    wrapper = mountIt()
    await flushPromises()

    // No task started, no lastTaskId stored
    expect(wrapper.find('.no-timer').exists()).toBe(true)
    expect(wrapper.find('[data-test="toggle-timer"]').exists()).toBe(false)
  })

  it('opens one popup: running tasks first, then recent ones it can start', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()

    // give Beta some past history, then run Alpha
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId2,
      startTime: new Date(Date.now() - 3_600_000).toISOString(),
      endTime: new Date(Date.now() - 1_800_000).toISOString(),
      note: '',
    })
    await timer.start(taskId1, '')
    await flushPromises()

    // open the popup by clicking the active-task name
    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    // running above, recent below — each task once
    expect(page().find('.running-list').text()).toContain('Alpha')
    const rows = page().findAll('.recent-list li')
    expect(rows.some((r) => r.text().includes('Alpha'))).toBe(false)

    // the play button on Beta's row starts it (the name navigates)
    const beta = rows.find((r) => r.text().includes('Beta'))!
    expect(beta.get('[data-test="recent-toggle"]').attributes('aria-label')).toContain('Beta')
    await beta.find('[data-test="recent-toggle"]').trigger('click')
    await flushPromises()
    expect(timer.isTaskRunning(taskId2)).toBe(true)
    expect(wrapper.emitted('changed')).toBeTruthy()
  })

  it('hides done tasks from the recent popup', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await tasks.loadAll()

    // Beta has past history (so it would appear in "recent") but is completed
    await repo.createEntry({
      taskId: taskId2,
      startTime: new Date(Date.now() - 3_600_000).toISOString(),
      endTime: new Date(Date.now() - 1_800_000).toISOString(),
      note: '',
    })
    await repo.setTaskDone(taskId2, true)
    await timer.start(taskId1, '') // run Alpha
    await tasks.loadAll()
    await tasks.loadTotals()
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    expect(page().find('.running-list').text()).toContain('Alpha') // running task shown
    const names = page()
      .findAll('[data-test="recent-name"]')
      .map((n) => n.text())
    expect(names).not.toContain('Beta') // completed task filtered out
  })

  it('lists unique task names in the recent popup', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()

    // a second task ALSO titled "Alpha" (a different task in another project)
    const c2 = await repo.createClient({ name: 'C2', color: '#123456', workspaceId: 'w1' })
    const p2 = await repo.createProject({
      name: 'P2',
      color: '#abcdef',
      clientId: c2.id,
      workspaceId: 'w1',
    })
    const dupAlpha = (await repo.createTask({ projectId: p2.id, title: 'Alpha' })).id
    await tasks.loadAll()

    const base = Date.now()
    await repo.createEntry({
      taskId: taskId1,
      startTime: new Date(base - 7_200_000).toISOString(),
      endTime: new Date(base - 7_000_000).toISOString(),
      note: '',
    })
    await repo.createEntry({
      taskId: dupAlpha,
      startTime: new Date(base - 3_600_000).toISOString(),
      endTime: new Date(base - 3_500_000).toISOString(),
      note: '',
    })
    await timer.start(taskId2, '') // Beta running, so the player renders
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    const rows = page().findAll('[data-test="recent-name"]')
    const alphaRows = rows.filter((r) => r.text().includes('Alpha'))
    expect(alphaRows).toHaveLength(1) // both "Alpha" tasks collapse to one
  })

  it('shows per-task totals for the recent tasks', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId2,
      startTime: new Date(Date.now() - 3_600_000).toISOString(),
      endTime: new Date(Date.now() - 1_800_000).toISOString(),
      note: '',
    })
    await tasks.loadAll()
    await tasks.loadTotals()
    await timer.start(taskId1, '')
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click') // open the popup
    await flushPromises()

    const beta = page()
      .findAll('.recent-list li')
      .find((li) => li.text().includes('Beta'))!
    expect(beta.find('[data-test="recent-total"]').text()).toContain('30') // 30 minutes
  })

  it('closes the popup when clicking outside', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(true)

    // a press anywhere outside the popup closes it
    await settle()
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(false)
  })

  // The pill's play and pause button sits beside the task name, outside the
  // popup: pressing it pauses or resumes and leaves the popup open.
  it('keeps the popup open when the pill play and pause button is pressed', async () => {
    wrapper = mountIt()
    await flushPromises()
    await useTasksStore().loadAll()
    const timer = useTimerStore()
    await timer.start(taskId1, '')
    await flushPromises()

    await wrapper.get('[data-test="active-task"]').trigger('click')
    await settle()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(true)

    const pp = wrapper.get('[data-test="toggle-timer"]').element as HTMLButtonElement
    pp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    pp.focus()
    pp.click()
    await settle()
    expect(timer.runningEntries).toHaveLength(0) // it did pause
    expect(page().find('[data-test="player-pop"]').exists()).toBe(true)

    // a press elsewhere still closes it
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(false)
  })

  it('closes the popup on Escape and gives the focus back to the task name', async () => {
    wrapper = mountIt()
    await flushPromises()
    await useTasksStore().loadAll()
    await useTimerStore().start(taskId1, '')
    await flushPromises()

    const name = wrapper.get('[data-test="active-task"]')
    ;(name.element as HTMLElement).focus()
    await name.trigger('click')
    await settle()
    expect(name.attributes('aria-expanded')).toBe('true')
    // the focus is in the popup, on its first row
    expect(page().get('[data-test="player-pop"]').element.contains(document.activeElement)).toBe(
      true,
    )

    pressEscape(document.activeElement!)
    await settle()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(false)
    expect(document.activeElement).toBe(name.element)
  })

  it('closes the popup from the task name it opened from', async () => {
    wrapper = mountIt()
    await flushPromises()
    await useTasksStore().loadAll()
    await useTimerStore().start(taskId1, '')
    await flushPromises()

    await wrapper.get('[data-test="active-task"]').trigger('click')
    await settle()
    await wrapper.get('[data-test="active-task"]').trigger('click')
    await settle()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(false)
  })

  it('navigates to a task via the task name and closes the popup', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()
    await page().find('.running-list .pop-name').trigger('click')
    await flushPromises()

    expect(page().find('[data-test="player-pop"]').exists()).toBe(false) // popup closed
  })

  it('starts a recent task alongside via the plus button', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()

    // give Beta past history so it shows in the recent list, then run Alpha
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId2,
      startTime: new Date(Date.now() - 3_600_000).toISOString(),
      endTime: new Date(Date.now() - 1_800_000).toISOString(),
      note: '',
    })
    await tasks.loadAll()
    await timer.start(taskId1, '') // Alpha running
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    const rows = page().findAll('.recent-list li')
    const beta = rows.find((r) => r.text().includes('Beta'))!
    await beta.find('[data-test="recent-alongside"]').trigger('click')
    await flushPromises()

    expect(timer.isTaskRunning(taskId1)).toBe(true) // Alpha still running
    expect(timer.isTaskRunning(taskId2)).toBe(true) // Beta added alongside
    expect(wrapper.emitted('changed')).toBeTruthy()
  })

  it('stops a running task from its row, keeping the popup open', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '') // Alpha running
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    expect(page().get('[data-test="running-stop"]').attributes('aria-label')).toContain('Alpha')
    await page().find('[data-test="running-stop"]').trigger('click')
    await flushPromises()

    expect(timer.isTaskRunning(taskId1)).toBe(false) // stopped in place
    expect(page().find('[data-test="player-pop"]').exists()).toBe(true)
  })

  it('keeps showing the first task name with a dot when running in parallel', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await flushPromises()
    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Alpha') // single task

    await timer.startAlongside(taskId2, '')
    await flushPromises()
    // the first task stays visible; a dot conveys the extra parallel task
    expect(wrapper.find('[data-test="active-task"]').text()).toBe('Alpha')
    expect(wrapper.findAll('[data-test="running-dot"]')).toHaveLength(1)
  })

  it('resumes all parallel tasks with one Play after Stop', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await timer.startAlongside(taskId2, '')
    await flushPromises()
    expect(timer.runningEntries).toHaveLength(2)

    // Stop (remembers the running set)
    await wrapper.find('[data-test="toggle-timer"]').trigger('click')
    await flushPromises()
    expect(timer.runningEntries).toHaveLength(0)
    expect(timer.lastRunningTaskIds).toEqual([taskId1, taskId2])
    // a paused group keeps its dots, hollow
    expect(wrapper.find('[data-test="running-dots"]').classes()).toContain('paused')
    expect(wrapper.findAll('[data-test="running-dot"]')).toHaveLength(1)

    // Play resumes BOTH tasks in parallel
    await wrapper.find('[data-test="toggle-timer"]').trigger('click')
    await flushPromises()
    expect(timer.isTaskRunning(taskId1)).toBe(true)
    expect(timer.isTaskRunning(taskId2)).toBe(true)
  })

  it('shows pause on the pill toggle while running, but keeps stop on the per-task rows', async () => {
    wrapper = mountIt()
    await flushPromises()
    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()

    // the pill only renders once there is a task to show, so start one first
    await timer.start(taskId1, '')
    await flushPromises()

    // running: two pause bars, and the tooltip says pause — this toggle preserves
    // the running set, so it resumes rather than ends anything
    const toggle = () => wrapper!.find('[data-test="toggle-timer"]')
    expect(toggle().findAll('rect')).toHaveLength(2)
    expect(toggle().findAll('polygon')).toHaveLength(0)
    expect(toggle().attributes('aria-label')).toBe('Pause timer')
    expect(toggle().attributes('title')).toBeUndefined()

    // the per-task transport in the popup ends its task, so it is a stop
    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()
    const runningRow = page().find('[data-test="running-stop"]')
    expect(runningRow.find('[data-test="stop-icon"]').exists()).toBe(true)
    expect(runningRow.attributes('title')).toBe('Stop timer')

    // paused: the toggle goes back to a single play triangle
    await toggle().trigger('click')
    await flushPromises()
    expect(toggle().findAll('polygon')).toHaveLength(1)
    expect(toggle().findAll('rect')).toHaveLength(0)
  })

  it('explains in the running popover that time is split evenly', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await timer.startAlongside(taskId2, '')
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    // the hint has to be true of the clocks beside it: two timers => half speed each
    expect(page().find('[data-test="split-hint"]').text()).toBe(
      'Elapsed time is split evenly between all running timers.',
    )
    const now = Date.now()
    const credited = timer.runningEntries.map((e) => timer.liveCreditedFor(e.id, now))
    expect(credited[0]).toBe(credited[1])
  })

  it('marks an entry running on another device in the running-timers popover', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const device = useDeviceStore()
    await device.load()
    await tasks.loadAll()

    const repo = await getRepository()
    await repo.startTimer(taskId1, '', device.id!) // owned by this device
    await repo.startTimer(taskId2, '', 'device-b') // running on another device
    await timer.init()
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    const foreignRow = page()
      .findAll('.running-list li')
      .find((r) => r.text().includes('Beta'))!
    const marker = foreignRow.find('[data-test="running-elsewhere"]')
    expect(marker.exists()).toBe(true)
    expect(marker.attributes('aria-label')).toBe('Running on another device')
  })

  it('says the AI assistant started an entry in the running-timers popover', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const device = useDeviceStore()
    await device.load()
    await tasks.loadAll()

    const repo = await getRepository()
    await repo.startTimer(taskId1, '', device.id!) // owned by this device
    await repo.startTimer(taskId2, '', 'ai-assistant') // started through the MCP server
    await timer.init()
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    const aiRow = page()
      .findAll('.running-list li')
      .find((r) => r.text().includes('Beta'))!
    expect(aiRow.find('[data-test="running-elsewhere"]').attributes('aria-label')).toBe(
      'Started by your AI assistant',
    )
  })

  it('does not mark an entry this device owns in the running-timers popover', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const device = useDeviceStore()
    await device.load()
    await tasks.loadAll()

    const repo = await getRepository()
    await repo.startTimer(taskId1, '', device.id!) // owned by this device
    await repo.startTimer(taskId2, '', 'device-b') // running on another device
    await timer.init()
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    const ownRow = page()
      .findAll('.running-list li')
      .find((r) => r.text().includes('Alpha'))!
    expect(ownRow.find('[data-test="running-elsewhere"]').exists()).toBe(false)
  })

  it('shows a timer running on another device as running, with Pause and stop-all', async () => {
    // the timers are one shared set: started on the desktop, it runs here too
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    const device = useDeviceStore()
    await device.load()
    await tasks.loadAll()

    const repo = await getRepository()
    await repo.startTimer(taskId1, '', 'device-b') // running only on another device
    await repo.startTimer(taskId2, '', 'device-b') // a second one, so Stop all is offered
    await timer.init()
    await flushPromises()

    expect(wrapper.find('[data-test="active-task"]').attributes('title')).toBe('Alpha')
    const toggle = wrapper.find('[data-test="toggle-timer"]')
    expect(toggle.findAll('rect')).toHaveLength(2)
    expect(toggle.attributes('aria-label')).toBe('Pause timer')
    expect(toggle.attributes('title')).toBeUndefined()
    expect(wrapper.find('.player').classes()).toContain('running')

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()
    expect(page().findAll('.running-list li')).toHaveLength(2)
    expect(page().find('[data-test="stop-all"]').exists()).toBe(true)
  })

  it('offers no Stop all for a single running timer', async () => {
    wrapper = mountIt()
    await flushPromises()
    await useTasksStore().loadAll()
    await useTimerStore().start(taskId1, '')
    await flushPromises()

    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()
    expect(page().find('[data-test="running-stop"]').exists()).toBe(true)
    expect(page().find('[data-test="stop-all"]').exists()).toBe(false)
  })

  it('pauses a timer running on another device from here', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()

    const repo = await getRepository()
    await repo.startTimer(taskId2, '', 'device-b') // Beta: running on the desktop
    await timer.init()
    await flushPromises()
    expect(wrapper.find('[data-test="active-task"]').attributes('title')).toBe('Beta')

    await wrapper.find('[data-test="toggle-timer"]').trigger('click')
    await flushPromises()

    expect(await repo.getRunningEntries()).toEqual([])
    // still naming it, now with Play to bring it back
    expect(wrapper.find('[data-test="active-task"]').attributes('title')).toBe('Beta')
    expect(wrapper.find('[data-test="toggle-timer"]').findAll('polygon')).toHaveLength(1)
  })

  it('stops every running timer via stop-all in the popover, without a redundant changed emit', async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await timer.start(taskId1, '')
    await timer.startAlongside(taskId2, '')
    await flushPromises()

    // Open the popover
    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()

    // Trigger stop-all
    await page().find('[data-test="stop-all"]').trigger('click')
    await flushPromises()

    expect(timer.runningEntries).toHaveLength(0)
    // stopEverything() routes through controls.stopAll(), which already refreshes
    // the shared stores (same instances TitleBar reads) — emitting 'changed' here
    // too would just trigger the same reload a second time.
    expect(wrapper.emitted('changed')).toBeFalsy()
  })

  it('play_button_announces_its_shortcut', async () => {
    wrapper = mountIt()
    await flushPromises()
    const tasks = useTasksStore()
    await tasks.loadAll()
    await useTimerStore().start(taskId1, '')
    await flushPromises()
    expect(wrapper.get('[data-test="toggle-timer"]').attributes('aria-keyshortcuts')).toBe(
      'Control+Alt+T',
    )
  })
})
