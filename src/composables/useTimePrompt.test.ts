import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useBreaksStore } from '@/stores/breaks'
import { useToastsStore } from '@/stores/toasts'
import { useSettingsStore } from '@/stores/settings'
import { writeHeartbeat } from './timerHeartbeat'
import type { IdleReturn } from './useIdleWatcher'
import { useTimePrompt } from './useTimePrompt'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-a'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

// The watcher listens to the desktop; the test calls its callback by hand.
let comeBack: (e: IdleReturn) => void = () => {}
vi.mock('./useIdleWatcher', () => ({
  useIdleWatcher: (cb: (e: IdleReturn) => void) => (comeBack = cb),
}))

const DAY = ['2026-10-09T00:00:00.000Z', '2026-10-10T00:00:00.000Z'] as const

async function runningTask(): Promise<string> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const t = await repo.createTask({ projectId: p.id, title: 'A' })
  await useTasksStore().loadAll()
  await useTimerStore().start(t.id, '')
  return t.id
}

function fresh() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'))
  setActivePinia(createPinia())
  __setRepository(createMemoryAdapter())
  localStorage.clear()
}

const at = (iso: string) => vi.setSystemTime(new Date(iso))
const MIN = 60_000

async function onlyEntry() {
  const entries = await (await getRepository()).listEntries({ from: DAY[0], to: DAY[1] })
  expect(entries).toHaveLength(1)
  return entries[0]
}

/**
 * The app ran a timer from 09:00, was last seen at 09:10 and opens again at
 * 12:00: a fresh store, as after a restart, holding the 10 minutes it banked.
 */
async function reopenedAfterClosing() {
  const taskId = await runningTask()
  at('2026-10-09T09:10:00.000Z')
  await useTimerStore().persistRunning()
  writeHeartbeat()
  at('2026-10-09T12:00:00.000Z')
  setActivePinia(createPinia())
  await useTasksStore().loadAll()
  const tp = useTimePrompt()
  await useTimerStore().init()
  tp.checkClosedGap()
  expect(tp.prompt.value).toMatchObject({
    reason: 'closed',
    awaySeconds: 2 * 3600 + 50 * 60,
    taskTitles: ['A'],
  })
  return { tp, taskId }
}

describe('useTimePrompt — worked', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('a closed app is credited the time it did not see, and the timer runs on', async () => {
    const { tp, taskId } = await reopenedAfterClosing()

    await tp.worked()

    expect((await onlyEntry()).durationMs).toBe(180 * MIN) // 10m banked + 2h 50m away
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(tp.prompt.value).toBeNull()
  })

  it('an idle timer already counted the time, so nothing changes', async () => {
    const taskId = await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T10:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })

    await tp.worked()

    const entry = await onlyEntry()
    expect(entry.endTime).toBeNull()
    expect(useTimerStore().liveCreditedFor(entry.id, Date.now())).toBe(60 * MIN)
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
  })
})

describe('useTimePrompt — did not work', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('an idle timer ends when the user left, without the away time, and stays stopped', async () => {
    await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T10:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })

    await tp.notWorking()

    expect(await onlyEntry()).toMatchObject({
      endTime: '2026-10-09T09:30:00.000Z',
      durationMs: 30 * MIN,
    })
    expect(useTimerStore().runningEntries).toEqual([])
    expect(tp.prompt.value).toBeNull()
  })

  it('a closed app ends the timer when it was last seen, and starts nothing', async () => {
    const { tp } = await reopenedAfterClosing()

    await tp.notWorking()

    expect(await onlyEntry()).toMatchObject({
      endTime: '2026-10-09T09:10:00.000Z',
      durationMs: 10 * MIN,
    })
    expect(useTimerStore().runningEntries).toEqual([])
  })
})

describe('useTimePrompt — was away', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('drops the away time from the task and keeps working, saving no break while breaks are off', async () => {
    const taskId = await runningTask()
    const tp = useTimePrompt()
    vi.setSystemTime(new Date('2026-10-09T10:00:00.000Z'))
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })

    await tp.wasAway()

    const repo = await getRepository()
    const entries = await repo.listEntries({ from: DAY[0], to: DAY[1] })
    expect(entries.find((e) => e.endTime !== null)?.endTime).toBe('2026-10-09T09:30:00.000Z')
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(await repo.listBreaks(...DAY)).toEqual([])
    expect(tp.prompt.value).toBeNull()
  })

  it('with breaks on, also saves the away time as a break', async () => {
    useSettingsStore().breaksEnabled = true
    const taskId = await runningTask()
    const tp = useTimePrompt()
    vi.setSystemTime(new Date('2026-10-09T10:00:00.000Z'))
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })
    expect(tp.prompt.value).not.toBeNull()

    await tp.wasAway()

    const repo = await getRepository()
    const entries = await repo.listEntries({ from: DAY[0], to: DAY[1] })
    const closed = entries.find((e) => e.endTime !== null)
    expect(closed?.endTime).toBe('2026-10-09T09:30:00.000Z')
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    const breaks = await repo.listBreaks(...DAY)
    expect(breaks).toMatchObject([
      { startTime: '2026-10-09T09:30:00.000Z', endTime: '2026-10-09T10:00:00.000Z' },
    ])
    expect(tp.prompt.value).toBeNull()
  })

  it('a break that cannot be saved is told, and the time stays discarded', async () => {
    useSettingsStore().breaksEnabled = true
    await runningTask()
    const tp = useTimePrompt()
    vi.setSystemTime(new Date('2026-10-09T10:00:00.000Z'))
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })
    vi.spyOn(useBreaksStore(), 'record').mockRejectedValue(new Error('disk full'))

    await tp.wasAway()

    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'The break could not be saved: disk full',
    ])
    expect(tp.prompt.value).toBeNull()
  })
})

describe('useTimePrompt — a timer started after the user left', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  // Back at 09:59, the user starts another task before the desktop is sure
  // they are back (it waits a minute): the prompt that follows names a timer
  // that did not run while they were away. Ending it "when they left" would
  // end it before it began, which the store refuses, and the dialog stayed.
  async function startedOnReturn() {
    await runningTask()
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Docs', color: '#0000ff' })
    const b = await repo.createTask({ projectId: p.id, title: 'B' })
    await useTasksStore().loadAll()
    const tp = useTimePrompt()
    at('2026-10-09T09:59:00.000Z')
    await useTimerStore().start(b.id, '')
    at('2026-10-09T10:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1740 })
    expect(tp.prompt.value).not.toBeNull()
    return { tp, taskId: b.id }
  }

  it('"was away" leaves it running and closes the prompt', async () => {
    const { tp, taskId } = await startedOnReturn()

    await tp.wasAway()

    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(tp.prompt.value).toBeNull()
  })

  it('"did not work" leaves it running and closes the prompt', async () => {
    const { tp, taskId } = await startedOnReturn()

    await tp.notWorking()

    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(tp.prompt.value).toBeNull()
  })
})

describe('useTimePrompt — an answer that fails', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('is told, and the prompt still closes', async () => {
    await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T10:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })
    vi.spyOn(useTimerStore(), 'stopAllAt').mockRejectedValue(new Error('disk full'))

    await tp.notWorking()

    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'Your answer could not be saved: disk full',
    ])
    expect(tp.prompt.value).toBeNull()
  })
})

describe('useTimePrompt — the timers stop while it is open', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  // Paused on the phone while away: the desktop only hears of it after it
  // asked. With no timer left to answer for, "Worked" would mean nothing.
  it('closes, since there is nothing left to ask about', async () => {
    await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T10:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })
    expect(tp.prompt.value).not.toBeNull()

    await useTimerStore().stopAll()
    await nextTick()

    expect(tp.prompt.value).toBeNull()
  })

  it('stays open while one of its timers still runs', async () => {
    await runningTask()
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Docs', color: '#0000ff' })
    const b = await repo.createTask({ projectId: p.id, title: 'B' })
    await useTasksStore().loadAll()
    await useTimerStore().startAlongside(b.id, '')
    const tp = useTimePrompt()
    at('2026-10-09T10:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })

    const [first] = useTimerStore().runningEntries
    await useTimerStore().stop(first.id)
    await nextTick()

    expect(tp.prompt.value).not.toBeNull()
  })
})

describe('useTimePrompt — the question outlives a reload', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  async function reloaded() {
    setActivePinia(createPinia())
    await useTasksStore().loadAll()
    const tp = useTimePrompt()
    await useTimerStore().init()
    tp.checkClosedGap()
    return tp
  }

  it('asks about the whole gap again when the app reloads before an answer', async () => {
    await reopenedAfterClosing() // asked at 12:00 about 09:10 – 12:00, not answered
    // the timer runs on while the question is open, and its heartbeat with it
    at('2026-10-09T12:05:00.000Z')
    writeHeartbeat()
    at('2026-10-09T12:10:00.000Z')
    const tp = await reloaded()
    expect(tp.prompt.value).toMatchObject({
      reason: 'closed',
      idleStartIso: '2026-10-09T09:10:00.000Z',
      awaySeconds: 3 * 3600,
    })
    await tp.notWorking()
    expect((await onlyEntry()).endTime).toBe('2026-10-09T09:10:00.000Z')
  })

  // While the question was open (12:00 – 12:05) the app ran and banked that
  // time; only 09:10 – 12:00 and 12:05 – 12:10 were closed. The answer must
  // credit or drop each part once.
  async function reloadedWithBankedTime() {
    await reopenedAfterClosing()
    at('2026-10-09T12:05:00.000Z')
    await useTimerStore().persistRunning() // the heartbeat banks as it beats
    writeHeartbeat()
    at('2026-10-09T12:10:00.000Z')
    const tp = await reloaded()
    expect((await onlyEntry()).durationMs).toBe(15 * MIN)
    return tp
  }

  it('"I worked" after a reload credits the time the app ran only once', async () => {
    const tp = await reloadedWithBankedTime()
    await tp.worked()
    await useTimerStore().stopAll()
    // 09:00 – 12:10, all of it worked
    expect((await onlyEntry()).durationMs).toBe(190 * MIN)
  })

  it('"I did not work" after a reload keeps only the time before the gap', async () => {
    const tp = await reloadedWithBankedTime()
    await tp.notWorking()
    const entry = await onlyEntry()
    expect(entry.endTime).toBe('2026-10-09T09:10:00.000Z')
    expect(entry.durationMs).toBe(10 * MIN)
  })

  it('a reload during an idle question asks about the idle time too', async () => {
    await runningTask()
    at('2026-10-09T10:00:00.000Z')
    const tp = useTimePrompt()
    comeBack({ idleStartIso: '2026-10-09T09:20:00.000Z', awaySeconds: 40 * 60 })
    expect(tp.prompt.value).toMatchObject({ reason: 'idle' })
    await useTimerStore().persistRunning() // the idle timer ran on: 60 min banked
    writeHeartbeat()
    at('2026-10-09T10:30:00.000Z')
    const again = await reloaded()
    expect(again.prompt.value).toMatchObject({
      reason: 'closed',
      idleStartIso: '2026-10-09T09:20:00.000Z',
      awaySeconds: 70 * 60,
    })
    await again.notWorking()
    expect((await onlyEntry()).durationMs).toBe(20 * MIN)
  })

  it('forgets the question once it is answered', async () => {
    const { tp } = await reopenedAfterClosing()
    await tp.worked()
    at('2026-10-09T12:05:00.000Z')
    writeHeartbeat()
    at('2026-10-09T12:10:00.000Z')
    const again = await reloaded()
    expect(again.prompt.value).toMatchObject({
      idleStartIso: '2026-10-09T12:05:00.000Z',
      awaySeconds: 5 * 60,
    })
  })
})

describe('useTimePrompt — after an update', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('asks nothing after an update restart, and the timer runs on', async () => {
    const taskId = await runningTask()
    at('2026-10-09T09:10:00.000Z')
    await useTimerStore().persistRunning()
    writeHeartbeat()
    at('2026-10-09T09:13:00.000Z') // three minutes of installing
    setActivePinia(createPinia())
    await useTasksStore().loadAll()
    const tp = useTimePrompt()
    await useTimerStore().init()

    tp.checkClosedGap({ afterUpdate: true })

    expect(tp.prompt.value).toBeNull()
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
  })

  it('still asks a question put before the update', async () => {
    await reopenedAfterClosing() // asked at 12:00 about 09:10 – 12:00, not answered
    at('2026-10-09T12:05:00.000Z')
    await useTimerStore().persistRunning()
    writeHeartbeat()
    at('2026-10-09T12:08:00.000Z') // the user installed the update instead
    setActivePinia(createPinia())
    await useTasksStore().loadAll()
    const tp = useTimePrompt()
    await useTimerStore().init()

    tp.checkClosedGap({ afterUpdate: true })

    expect(tp.prompt.value).toMatchObject({
      reason: 'closed',
      idleStartIso: '2026-10-09T09:10:00.000Z',
    })
    await tp.notWorking()
    expect((await onlyEntry()).durationMs).toBe(10 * MIN)
  })
})

/**
 * The watcher asks at the first input back, so a stray one in the night (a
 * nudged mouse) reports the absence in two parts that meet at it.
 */
describe('useTimePrompt — a stray input while away', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('asks about the whole absence once, and "did not work" ends the timer when the user left', async () => {
    await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T11:00:00.000Z') // the nudge, nobody there to answer
    comeBack({ idleStartIso: '2026-10-09T09:10:00.000Z', awaySeconds: 110 * 60 })
    at('2026-10-09T13:00:00.000Z') // back for real
    comeBack({ idleStartIso: '2026-10-09T11:00:00.000Z', awaySeconds: 120 * 60 })

    expect(tp.prompt.value).toMatchObject({
      reason: 'idle',
      idleStartIso: '2026-10-09T09:10:00.000Z',
      awaySeconds: 230 * 60,
    })
    await tp.notWorking()

    const entry = await onlyEntry()
    expect(entry.endTime).toBe('2026-10-09T09:10:00.000Z')
    expect(entry.durationMs).toBe(10 * MIN)
  })

  it('folds a piece too short to ask about into the rest of the absence', async () => {
    await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T09:13:00.000Z') // nudged after 3 minutes: under the 5-minute threshold
    comeBack({ idleStartIso: '2026-10-09T09:10:00.000Z', awaySeconds: 3 * 60 })
    expect(tp.prompt.value).toBeNull()
    at('2026-10-09T09:15:00.000Z') // and again, the next piece starts 20 s after the nudge
    comeBack({ idleStartIso: '2026-10-09T09:13:20.000Z', awaySeconds: 100 })
    at('2026-10-09T13:00:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:15:00.000Z', awaySeconds: 225 * 60 })

    expect(tp.prompt.value).toMatchObject({
      idleStartIso: '2026-10-09T09:10:00.000Z',
      awaySeconds: (3 + 225) * 60 + 100,
    })
  })

  it('does not fold a short absence the user came back from and worked after', async () => {
    await runningTask()
    const tp = useTimePrompt()
    at('2026-10-09T09:13:00.000Z')
    comeBack({ idleStartIso: '2026-10-09T09:10:00.000Z', awaySeconds: 3 * 60 })
    at('2026-10-09T13:00:00.000Z') // worked 09:13 – 10:00, then away
    comeBack({ idleStartIso: '2026-10-09T10:00:00.000Z', awaySeconds: 180 * 60 })

    expect(tp.prompt.value).toMatchObject({
      idleStartIso: '2026-10-09T10:00:00.000Z',
      awaySeconds: 180 * 60,
    })
  })
})
