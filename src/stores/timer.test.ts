import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia, type Pinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { runsElsewhere, useTimerStore } from './timer'
import { useTasksStore } from './tasks'
import { useDeviceStore } from './device'
import { useTimerControls } from '@/composables/useTimerControls'
import { settingKey } from '@/config/app'
import { i18n } from '@/i18n'
import { TaskHoldsNoTimeError } from '@/storage/taskTypeErrors'

// This device's id, as the mocked Tauri command would answer it. Every timer
// path that starts a running entry reads this through the device store, so
// pinning it here lets the ordering tests below assert the real value landed
// on the entry rather than the "no device identity" fallback.
let deviceAnswer: string | null = 'device-xyz'
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return deviceAnswer
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

async function seedTask(): Promise<string> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const t = await repo.createTask({ projectId: p.id, title: 'Build' })
  return t.id
}

async function seedTwoTasks(): Promise<[string, string]> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const a = await repo.createTask({ projectId: p.id, title: 'A' })
  const b = await repo.createTask({ projectId: p.id, title: 'B' })
  return [a.id, b.id]
}

/** Let every pending promise chain run to its next real suspension point. A
 *  macrotask, not `await Promise.resolve()`: the paths under test await several
 *  times in a row, and one microtask tick would only advance them one step. */
function settleMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('timerStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    deviceAnswer = 'device-xyz'
  })
  // A spy left in place keeps its calls: the next spy on the same method is it.
  afterEach(() => vi.restoreAllMocks())

  it('says a timer runs elsewhere only when another device has claimed it', async () => {
    await useDeviceStore().load() // device-xyz
    const entry = (ownerDeviceId: string | null) =>
      ({ ownerDeviceId }) as Parameters<typeof runsElsewhere>[0]
    expect(runsElsewhere(entry('device-b'))).toBe(true)
    expect(runsElsewhere(entry('device-xyz'))).toBe(false)
    // nobody has claimed it yet: not elsewhere either
    expect(runsElsewhere(entry(null))).toBe(false)
  })

  it('reactivates a done task when started (shared logic for every start path)', async () => {
    const taskId = await seedTask()
    const repo = await getRepository()
    await repo.setTaskDone(taskId, true)
    const tasks = useTasksStore()
    await tasks.loadAll()
    expect(tasks.lookup.get(taskId)?.done).toBe(true)

    const timer = useTimerStore()
    await timer.start(taskId, '')

    expect(tasks.lookup.get(taskId)?.done).toBe(false)
  })

  it('reactivates a done task when started alongside', async () => {
    const taskId = await seedTask()
    const repo = await getRepository()
    await repo.setTaskDone(taskId, true)
    const tasks = useTasksStore()
    await tasks.loadAll()

    const timer = useTimerStore()
    await timer.startAlongside(taskId, '')

    expect(tasks.lookup.get(taskId)?.done).toBe(false)
  })

  it('remembers the last task after stopping (for restart)', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    await timer.start(taskId, 'work')
    await timer.stopAll()
    expect(timer.primaryEntry).toBeNull()
    expect(timer.lastTaskId).toBe(taskId)
    expect(localStorage.getItem(settingKey('lastTaskId'))).toBe(taskId)
  })

  it('preserves the whole group on stopAll so a single resume brings them back', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    expect(timer.lastRunningTaskIds).toEqual([a, b])

    await timer.stopAll() // pause all
    expect(timer.lastRunningTaskIds).toEqual([a, b]) // preserved for resume

    await timer.resumeTasks(timer.lastRunningTaskIds)
    expect(timer.isTaskRunning(a)).toBe(true)
    expect(timer.isTaskRunning(b)).toBe(true)
  })

  it('drops individually-stopped tasks from the resume set', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')

    await timer.stop(timer.runningEntries[0].id) // end A
    expect(timer.lastRunningTaskIds).toEqual([b])
    await timer.stop(timer.runningEntries[0].id) // end B
    expect(timer.runningEntries).toHaveLength(0)
    expect(timer.lastRunningTaskIds).toEqual([]) // nothing to resume — A/B were ended
  })

  it('starts a timer and exposes the running entry + startMs', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    await timer.start(taskId, 'work')
    expect(timer.primaryEntry).not.toBeNull()
    expect(timer.primaryEntry?.endTime).toBeNull()
    expect(timer.startMs).toBe(Date.parse(timer.primaryEntry!.startTime))
  })

  it('stops the timer (clears running, startMs null)', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    await timer.start(taskId, '')
    await timer.stopAll()
    expect(timer.primaryEntry).toBeNull()
    expect(timer.startMs).toBeNull()
  })

  it('init() picks up an already-running entry from the repository', async () => {
    const taskId = await seedTask()
    const repo = await getRepository()
    await repo.startTimer(taskId, 'left running', 'test-device')
    const timer = useTimerStore()
    await timer.init()
    expect(timer.primaryEntry?.note).toBe('left running')
  })

  it('init() loads this device’s id before returning, so ownership checks never race it', async () => {
    const timer = useTimerStore()
    await timer.init()
    expect(useDeviceStore().id).toBe('device-xyz')
  })

  it('start() stamps the new entry with this device’s real id, not a placeholder', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    const entry = await timer.start(taskId, '')
    expect(entry.ownerDeviceId).toBe('device-xyz')
  })

  it('starting a timer without a device_id command falls back to a generated id rather than null', async () => {
    // A generated-and-persisted fallback (see device.ts), not null: a null
    // owner on a running entry means "unclaimed", so a build without the
    // command must still stamp a real id or nothing ever banks its own timer.
    deviceAnswer = null
    const taskId = await seedTask()
    const timer = useTimerStore()
    const entry = await timer.start(taskId, '')
    expect(entry.ownerDeviceId).toBeTruthy()
    expect(useDeviceStore().id).toBe(entry.ownerDeviceId)
  })

  it('starting a new task stops the previous run (single running entry)', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    const first = await timer.start(taskId, 'a')
    await timer.start(taskId, 'b')
    const repo = await getRepository()
    const reloaded = (
      await repo.listEntries({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' })
    ).find((e) => e.id === first!.id)
    expect(reloaded?.endTime).not.toBeNull()
  })

  it('stopAllAt ends the running entry at a given time and clears running', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    const started = await timer.start(taskId, 'work')
    const end = new Date(Date.parse(started!.startTime) + 60_000).toISOString()
    await timer.stopAllAt(end)
    expect(timer.primaryEntry).toBeNull()
    const repo = await getRepository()
    const reloaded = (
      await repo.listEntries({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' })
    ).find((e) => e.id === started!.id)
    expect(reloaded?.endTime).toBe(end)
    // finished: nobody's to bank, and no beat that looks alive
    expect(reloaded?.ownerDeviceId).toBeNull()
    expect(reloaded?.heartbeatAt).toBeNull()
  })

  // a real id or none: '' would be one identity shared by every device without one
  it('refuses to start a timer without a device id', async () => {
    const taskId = await seedTask()
    const device = useDeviceStore()
    vi.spyOn(device, 'load').mockResolvedValue()
    await expect(useTimerStore().start(taskId, '')).rejects.toThrow(/device id/i)
    expect(await (await getRepository()).getRunningEntries()).toEqual([])
  })

  it('discardIdleAndResumeAll stops the old entry at idle-start and starts a fresh one', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    const started = await timer.start(taskId, 'work')
    const idleStart = new Date(Date.parse(started!.startTime) + 30_000).toISOString()
    await timer.discardIdleAndResumeAll(idleStart)
    // a new running entry exists, different from the old one
    expect(timer.primaryEntry).not.toBeNull()
    expect(timer.primaryEntry!.id).not.toBe(started!.id)
    expect(timer.primaryEntry!.endTime).toBeNull()
    const repo = await getRepository()
    const old = (
      await repo.listEntries({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' })
    ).find((e) => e.id === started!.id)
    expect(old?.endTime).toBe(idleStart)
  })

  it('a refused start on a to-do shows translated text', async () => {
    const repo = await getRepository()
    const a = await seedTask()
    await (repo as MemoryRepository).setTaskType(a, 'todo')
    const timer = useTimerStore()

    await expect(timer.start(a, '')).rejects.toBeInstanceOf(TaskHoldsNoTimeError)

    expect(timer.error).toBe(i18n.global.t('errors.taskHoldsNoTime'))
    expect(timer.error).toBe('This task is a to-do and holds no time.')
  })

  it('discardIdleAndResumeAll does not restart a todo', async () => {
    const repo = await getRepository()
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    await (repo as MemoryRepository).setTaskType(a, 'todo')
    await useTasksStore().loadAll()

    await timer.discardIdleAndResumeAll(new Date(Date.now() + 60_000).toISOString())

    expect((await repo.getRunningEntries()).map((e) => e.taskId)).toEqual([b])
  })

  it('going idle does not stop a timer running on another device', async () => {
    // A laptop waking from sleep must not end the desktop's live timer at the
    // laptop's idea of when the user stepped away.
    const repo = await getRepository()
    const [a, b] = await seedTwoTasks()
    await repo.startTimer(b, '', 'device-b') // the desktop's timer
    const timer = useTimerStore()
    await timer.start(a, '') // this device's own
    await timer.init()

    // Any ISO timestamp works: stopAllAt only uses it as the closed entry's
    // end_time, never compares it against a fixed calendar date.
    const idleStart = new Date(Date.now() + 60_000).toISOString()
    await timer.stopAllAt(idleStart)

    const stillRunning = await repo.getRunningEntries()
    expect(stillRunning).toHaveLength(1)
    expect(stillRunning[0].ownerDeviceId).toBe('device-b')
  })

  it('pressing play on a task switches away from a timer running on another device', async () => {
    // the timers are one shared set: switching here switches everywhere, so two
    // devices never run different timers
    deviceAnswer = 'device-a'
    const repo = await getRepository()
    const [a, b] = await seedTwoTasks()
    await repo.startTimer(b, '', 'device-b')
    const timer = useTimerStore()
    await timer.init()

    await timer.start(a, '')

    const running = await repo.getRunningEntries()
    expect(running.map((e) => [e.taskId, e.ownerDeviceId])).toEqual([[a, 'device-a']])
  })

  it('resuming after an idle prompt does not double a task running elsewhere', async () => {
    // discardIdleAndResumeAll snapshots every running entry, stops them, then
    // starts each one again. Once stopAllAt leaves foreign entries alone, an
    // unnarrowed snapshot gives the desktop's task a SECOND open entry here —
    // two entries accruing for one task, which on an invoicing tool is a wrong
    // bill.
    const repo = await getRepository()
    const [a, b] = await seedTwoTasks()
    await repo.startTimer(b, '', 'device-b')
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.init()

    const idleStart = new Date(Date.now() + 60_000).toISOString()
    await timer.discardIdleAndResumeAll(idleStart)

    const running = await repo.getRunningEntries()
    expect(running.filter((e) => e.taskId === b)).toHaveLength(1)
    expect(running.find((e) => e.taskId === b)!.ownerDeviceId).toBe('device-b')
  })

  it('stopAllAt drops the away time (banked through idle) from the saved duration', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-07-11T08:00:00.000Z'))
      const taskId = await seedTask()
      const timer = useTimerStore()
      const started = await timer.start(taskId, '') // session starts 08:00

      // 10 minutes elapse; the heartbeat banks them (segment start advances)
      vi.setSystemTime(new Date('2026-07-11T08:10:00.000Z'))
      await timer.persistRunning()

      // the user was idle for the last 6 minutes (stepped away at 08:04)
      const idleStart = new Date('2026-07-11T08:04:00.000Z').toISOString()
      await timer.stopAllAt(idleStart, 6 * 60_000)

      const repo = await getRepository()
      const saved = (
        await repo.listEntries({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' })
      ).find((e) => e.id === started!.id)
      expect(saved?.endTime).toBe(idleStart)
      expect(saved?.durationMs).toBe(4 * 60_000) // 10m worked − 6m away = 4m
    } finally {
      vi.useRealTimers()
    }
  })

  // The store has no toggle(): useTimerControls() (shared by the NowPlaying
  // widget and the `timer.toggle` command) is the single toggle path.
  it('toggle (via useTimerControls) stops when running, starts last task when not running', async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    const controls = useTimerControls()
    await useTasksStore().loadAll() // as the title bar does at launch
    await timer.start(taskId, '')
    expect(timer.primaryEntry).not.toBeNull()
    await controls.toggle()
    expect(timer.primaryEntry).toBeNull()
    // toggle again should restart
    await controls.toggle()
    expect(timer.primaryEntry).not.toBeNull()
    expect(timer.primaryEntry?.taskId).toBe(taskId)
  })

  it('does not bank an entry another device owns, but still shows it', async () => {
    const nowSpy = vi.spyOn(Date, 'now')
    try {
      deviceAnswer = 'device-a'
      nowSpy.mockReturnValue(0)
      const repo = await getRepository()
      const taskId = await seedTask()
      // the desktop's timer, already running and owned elsewhere
      const entry = await repo.startTimer(taskId, '', 'device-b')
      const spy = vi.spyOn(repo, 'setEntryDuration')

      const timer = useTimerStore()
      await timer.init() // this device is 'device-a'
      nowSpy.mockReturnValue(60_000) // a beat later, on this device's own clock
      await timer.persistRunning()

      expect(spy).not.toHaveBeenCalled()
      expect(timer.runningEntries).toHaveLength(1)
      // A non-owned segment is re-derived from the owner's real heartbeat, not
      // this device's clock (which is all `Date.now` mocks here) — so the query
      // point has to be measured from that heartbeat too.
      expect(
        timer.liveCreditedFor(
          timer.runningEntries[0].id,
          Date.parse(entry.heartbeatAt ?? entry.startTime) + 5_000,
        ),
      ).toBeGreaterThan(0)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('claims a running entry that nobody owns rather than leaving it frozen', async () => {
    // Anything predating entry ownership has owner_device_id NULL. Nobody may
    // bank it (nobody may treat NULL as "mine"), so the claim path is what
    // adopts it instead of leaving the clock frozen forever.
    deviceAnswer = 'device-a'
    // `setEntryOwner` is off the shared `Repository` interface (test-only, so
    // other adapters need not implement it); held here as the concrete
    // memory-adapter instance instead of going through `getRepository()`,
    // which only knows the narrower type.
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-b')
    await repo.setEntryOwner(entry.id, null) // a test-only shim on the memory adapter
    const claim = vi.spyOn(repo, 'claimRunningEntry')

    const timer = useTimerStore()
    await timer.init()
    await timer.persistRunning()

    expect(claim).toHaveBeenCalledWith(entry.id, 'device-a')
    const running = await repo.getRunningEntries()
    expect(running[0].ownerDeviceId).toBe('device-a')
  })

  it('says so when a claim fails for another reason than the owner still beating', async () => {
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-b')
    await repo.setEntryHeartbeat(entry.id, '2020-01-01T00:00:00.000Z')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    // the expected refusal, however often it is asked: another device claimed it first
    const claim = vi
      .spyOn(repo, 'claimRunningEntry')
      .mockRejectedValue(new Error(`entry ${entry.id} is still being tracked on another device`))
    const timer = useTimerStore()
    await timer.init()
    await timer.persistRunning()
    expect(claim).toHaveBeenCalled()
    expect(logged).not.toHaveBeenCalled()

    claim.mockRejectedValue(new Error('database disk image is malformed'))
    await timer.persistRunning()
    expect(logged).toHaveBeenCalledOnce()
    expect(String(logged.mock.calls[0][0])).toMatch(new RegExp(entry.id))
  })

  it('takes over a silent owner exactly once, not on every beat', async () => {
    // `setEntryHeartbeat` is off the shared `Repository` interface (see
    // memoryAdapter.ts) — held here as the concrete memory-adapter instance,
    // set as the active repo so the store's own `getRepository()` calls reach
    // this same instance rather than a disconnected one.
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-b')
    // eight missed beats
    await repo.setEntryHeartbeat(entry.id, '2020-01-01T00:00:00.000Z')
    const claim = vi.spyOn(repo, 'claimRunningEntry')

    const timer = useTimerStore()
    await timer.init()
    await timer.persistRunning()
    await timer.persistRunning()

    expect(claim).toHaveBeenCalledTimes(1)
  })

  it('stops banking an entry it has just lost, instead of rejecting every beat', async () => {
    // device-b took over while this device's store still held itself as owner.
    // Rust refuses the write; the rejection must be absorbed and the entry
    // refreshed, not thrown out of the heartbeat on every tick forever.
    deviceAnswer = 'device-a'
    // `setEntryHeartbeat` is off the shared `Repository` interface — see the
    // note above.
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-a')
    const timer = useTimerStore()
    await timer.init()
    // eight missed beats: makes the handover below a legal claim, not a refusal
    await repo.setEntryHeartbeat(entry.id, '2020-01-01T00:00:00.000Z')
    await repo.claimRunningEntry(entry.id, 'device-b') // handover behind our back

    await expect(timer.persistRunning()).resolves.toBeUndefined()

    expect(timer.runningEntries[0].ownerDeviceId).toBe('device-b')
    const spy = vi.spyOn(repo, 'setEntryDuration')
    await timer.persistRunning()
    expect(spy).not.toHaveBeenCalled()
  })

  it("shows a non-owned timer at the owner's banked value plus the time since its heartbeat", async () => {
    // The display rule, directly: duration_ms + (now - heartbeat_at). Seeding
    // segmentStartMs at load time instead loses everything since the owner's last
    // beat, so the laptop sits up to 15 seconds behind the desktop forever.
    // `setEntryHeartbeat` is off the shared `Repository` interface — see the
    // note above.
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-b')
    const beat = '2026-09-26T12:00:00.000Z'
    await repo.setEntryDuration(entry.id, 60_000, 'device-b')
    await repo.setEntryHeartbeat(entry.id, beat)

    const timer = useTimerStore()
    await timer.init()

    expect(timer.liveCreditedFor(entry.id, Date.parse(beat) + 5_000)).toBe(65_000)
  })

  it("re-reads a non-owned timer on each beat, so its value tracks the owner's", async () => {
    // Without the re-seed the non-owner's segment advances on its own clock while
    // duration_ms advances on the owner's, and the two drift apart with nothing
    // correcting them. A non-owned timer must stay within one beat of the owner's.
    // `setEntryHeartbeat` is off the shared `Repository` interface — see the
    // note above.
    //
    // The fixture numbers matter here. This device only ever observes ONE
    // running entry, so it assumes a constant local speed of 1 (speedFor(1))
    // when extrapolating. If the owner's banked delta between heartbeats
    // ALSO implies rate 1 (e.g. 60_000 -> 75_000 over the 15s gap), then
    // stale-extrapolate-from-the-old-heartbeat and
    // fresh-extrapolate-from-the-new-heartbeat land on the exact same number
    // by construction — the test would pass whether or not the re-read ever
    // ran. So the owner here banks at HALF that implied rate instead (as it
    // would if, on the owner's own machine, a second timer was briefly
    // running in parallel): 60_000 -> 67_500 over the same 15s. That rate
    // mismatch is what only a fresh read can correct.
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-b')
    const first = '2026-09-26T12:00:00.000Z'
    await repo.setEntryDuration(entry.id, 60_000, 'device-b')
    await repo.setEntryHeartbeat(entry.id, first)

    const timer = useTimerStore()
    await timer.init()

    // the owner puts in another 15s, but at half rate (7_500ms banked, not 15_000ms)
    const second = '2026-09-26T12:00:15.000Z'
    await repo.setEntryDuration(entry.id, 67_500, 'device-b')
    await repo.setEntryHeartbeat(entry.id, second)
    // rebalance's own staleness check (isStale, for claiming) compares its `now`
    // argument against this fixed calendar heartbeat — pinned close to it here,
    // or a run on a later real-world day would see the owner as silent for two
    // minutes and claim the entry instead of merely re-reading it.
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(second) + 1_000)
    try {
      await timer.persistRunning()

      // Fresh: 67_500 (owner's latest bank) + 1s since the new heartbeat = 68_500.
      // Stale (no re-read) would instead extrapolate the OLD 60_000/first at
      // local speed 1 across the full 16s gap = 76_000 — a different number,
      // proving this assertion actually depends on the re-read.
      expect(timer.liveCreditedFor(entry.id, Date.parse(second) + 1_000)).toBe(68_500)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('banks an owned timer from its local segment, not from what the database stored', async () => {
    // The owner is the authority on its own entry: re-deriving it from the
    // database would throw away the sub-beat time it has accrued since it last
    // banked, and would credit the whole gap since the stored heartbeat instead.
    //
    // The fixture makes the two answers different numbers on purpose: asserting
    // only `after > before` would hold for any monotonic segment, a DB
    // re-derivation included. Here the entry carries 60s banked against a
    // heartbeat 10s before `init()`, so
    // "advance the local segment by 5s" lands on 65_000 while "re-derive from
    // duration_ms + (now - heartbeat_at)" lands on 75_000.
    deviceAnswer = 'device-a'
    // `setEntryHeartbeat` is off the shared `Repository` interface — see the
    // note above.
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-a')
    await repo.setEntryDuration(entry.id, 60_000, 'device-a')
    const beat = '2026-09-26T12:00:00.000Z'
    await repo.setEntryHeartbeat(entry.id, beat)

    // Its own clock, pinned in offsets from the fixture's heartbeat: a real
    // `Date.now()` here would put `init()` days past that literal and make the
    // owner look silent enough to be claimed.
    const loadedAt = Date.parse(beat) + 10_000
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(loadedAt)
    try {
      const timer = useTimerStore()
      await timer.init()

      nowSpy.mockReturnValue(loadedAt + 5_000)
      await timer.persistRunning()

      const stored = (await repo.getRunningEntries()).find((r) => r.id === entry.id)!
      expect(stored.durationMs).toBe(65_000)
      expect(timer.liveCreditedFor(entry.id, loadedAt + 5_000)).toBe(65_000)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('seeds an owned timer at its banked value counting from now, not from its heartbeat', async () => {
    // `segmentFor`'s owned branch, pinned directly. A device that just loaded
    // owns sub-beat time the database has not seen, so its segment starts at
    // `durationMs` as of *now*. Extrapolating from `heartbeatAt` instead would
    // hand the owner the whole gap since its last write a second time — here
    // 10_000 ms of it, on top of the 60_000 already banked.
    deviceAnswer = 'device-a'
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-a')
    await repo.setEntryDuration(entry.id, 60_000, 'device-a')
    const beat = '2026-09-26T12:00:00.000Z'
    await repo.setEntryHeartbeat(entry.id, beat)

    const loadedAt = Date.parse(beat) + 10_000
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(loadedAt)
    try {
      const timer = useTimerStore()
      await timer.init()

      expect(timer.liveCreditedFor(entry.id, loadedAt)).toBe(60_000)
      expect(timer.liveCreditedFor(entry.id, loadedAt + 5_000)).toBe(65_000)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('does not surface the normal handover refusal, but does surface anything else', async () => {
    // A bare `catch {}` around the bank write cannot tell "another device just
    // claimed this" from "disk is full" — the first is routine and must stay
    // silent, the second must not vanish with it.
    deviceAnswer = 'device-a'
    const repo = await getRepository()
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-a')
    const timer = useTimerStore()
    await timer.init()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.spyOn(repo, 'setEntryDuration').mockRejectedValueOnce(
        new Error(
          `entry ${entry.id} is running on another device (owner device-b); only its owner banks its duration`,
        ),
      )

      await expect(timer.persistRunning()).resolves.toBeUndefined()

      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('logs an unexpected banking failure instead of swallowing it silently', async () => {
    deviceAnswer = 'device-a'
    const repo = await getRepository()
    const taskId = await seedTask()
    const entry = await repo.startTimer(taskId, '', 'device-a')
    const timer = useTimerStore()
    await timer.init()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.spyOn(repo, 'setEntryDuration').mockRejectedValueOnce(new Error('disk is full'))

      // A genuine failure must not escape either — `persistRunning` runs from
      // an un-awaited heartbeat callback — but it must be visible, not silent.
      await expect(timer.persistRunning()).resolves.toBeUndefined()

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining(entry.id),
        expect.objectContaining({ message: 'disk is full' }),
      )
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('logs, rather than throws, when re-reading running entries fails mid-beat', async () => {
    // This read sits outside every existing try/catch: unguarded, its rejection
    // would escape `persistRunning` into the heartbeat's un-awaited callback and
    // become an unhandled rejection every 15 seconds.
    deviceAnswer = 'device-a'
    const repo = await getRepository()
    const taskId = await seedTask()
    // owned elsewhere, so rebalance takes the "foreign" re-read path
    await repo.startTimer(taskId, '', 'device-b')
    const timer = useTimerStore()
    await timer.init()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.spyOn(repo, 'getRunningEntries').mockRejectedValueOnce(new Error('database is locked'))

      await expect(timer.persistRunning()).resolves.toBeUndefined()

      expect(errorSpy).toHaveBeenCalled()
      // And the beat keeps the set it already had: the re-read reconciles the
      // whole list, so treating a failed read as "nothing is running" would
      // make every timer vanish from the screen whenever the database hiccups.
      expect(timer.runningEntries).toHaveLength(1)
    } finally {
      errorSpy.mockRestore()
    }
  })

  describe('discover', () => {
    let repo: Awaited<ReturnType<typeof getRepository>>
    let taskId: string

    beforeEach(async () => {
      repo = await getRepository()
      taskId = await seedTask()
    })

    afterEach(() => vi.useRealTimers())

    it('shows a timer another device started while this one was idle', async () => {
      vi.useFakeTimers({ now: new Date('2026-01-01T10:00:00Z') })
      const timer = useTimerStore()
      await timer.init()
      expect(timer.runningEntries).toHaveLength(0)

      // Another device starts a timer: written straight to the store the app reads.
      await repo.startTimer(taskId, '', 'other-device')

      await timer.discover()

      expect(timer.runningEntries.map((e) => e.taskId)).toEqual([taskId])
      // Counting up, not frozen: 30 s later the live value moved.
      const id = timer.runningEntries[0].id
      const before = timer.liveCreditedFor(id, Date.now())
      vi.setSystemTime(new Date('2026-01-01T10:00:30Z'))
      expect(timer.liveCreditedFor(id, Date.now())).toBeGreaterThan(before)
    })

    it('does not bank a foreign timer whose owner is still beating', async () => {
      vi.useFakeTimers({ now: new Date('2026-01-01T10:00:00Z') })
      const entry = await repo.startTimer(taskId, '', 'other-device')
      const setDuration = vi.spyOn(repo, 'setEntryDuration')
      const claim = vi.spyOn(repo, 'claimRunningEntry')
      const timer = useTimerStore()
      await timer.init()
      await timer.discover()
      expect(setDuration).not.toHaveBeenCalled()
      expect(claim).not.toHaveBeenCalled()
      expect(timer.runningEntries.map((e) => e.id)).toEqual([entry.id])
    })

    it('re-reads the running set even while this device has a timer of its own', async () => {
      // It used to stand down here and leave the heartbeat to notice another
      // device's change, up to 15 seconds later.
      const timer = useTimerStore()
      await timer.init()
      await timer.start(taskId, '')
      const read = vi.spyOn(repo, 'getRunningEntries')
      await timer.discover()
      expect(read).toHaveBeenCalledTimes(1)
    })

    it('writes nothing for its own timer: banking stays with the heartbeat', async () => {
      const timer = useTimerStore()
      await timer.init()
      await timer.start(taskId, '')
      const setDuration = vi.spyOn(repo, 'setEntryDuration')
      await timer.discover()
      expect(setDuration).not.toHaveBeenCalled()
    })

    it('is a no-op before init() has completed at least once', async () => {
      // useRemoteTimerDiscovery fires its first beat synchronously during
      // App.vue's setup, before the component's own `await timer.init()` has
      // run — so a freshly created store, never yet init()'d, must not let
      // discover() go read the running set on its own.
      const timer = useTimerStore()
      const read = vi.spyOn(repo, 'getRunningEntries')
      await timer.discover()
      expect(read).not.toHaveBeenCalled()
      expect(timer.runningEntries).toHaveLength(0)
    })

    it('concurrent init() and discover() on a device with its own running entry end with exactly that entry and no writes', async () => {
      // This device left its own timer running last session (already in the
      // repo, owned by this device). On the next launch,
      // useRemoteTimerDiscovery's synchronous first beat calls discover()
      // before App.vue's onMounted has awaited timer.init(): two unordered
      // reads of the running set racing to publish over each other.
      // discover() stands down via the `initialized` gate rather than rely on
      // the localRevision guard, but this test cannot tell the two apart: with
      // one running entry and no local start/stop in flight, both reads settle
      // on the same set either way. It pins the end state (own entry, no
      // writes), not the mechanism; the test above pins the gate.
      const entry = await repo.startTimer(taskId, '', 'device-xyz')
      const setDuration = vi.spyOn(repo, 'setEntryDuration')
      const claim = vi.spyOn(repo, 'claimRunningEntry')
      const timer = useTimerStore()

      await Promise.all([timer.init(), timer.discover()])

      expect(timer.runningEntries.map((e) => e.id)).toEqual([entry.id])
      expect(setDuration).not.toHaveBeenCalled()
      expect(claim).not.toHaveBeenCalled()
    })

    it('counts a foreign timer from now when its heartbeat is ahead of this clock', async () => {
      vi.useFakeTimers({ now: new Date('2026-01-01T10:00:00Z') })
      const entry = await repo.startTimer(taskId, '', 'other-device')
      // The owner's clock runs two minutes ahead: it stamped a heartbeat "in the future".
      vi.setSystemTime(new Date('2026-01-01T10:02:00Z'))
      await repo.setEntryDuration(entry.id, 60_000, 'other-device') // stamps heartbeat_at = now
      // Rewind the clock back to the original time before init().
      vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
      const timer = useTimerStore()
      await timer.init()
      const id = timer.runningEntries[0].id
      const at0 = timer.liveCreditedFor(id, Date.now())
      vi.setSystemTime(new Date('2026-01-01T10:00:10Z'))
      expect(timer.liveCreditedFor(id, Date.now())).toBeGreaterThan(at0)
    })
  })
})

describe('timer store — parallel', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })

  it('start switches: only one running at a time', async () => {
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    await timer.start(t1, '')
    await timer.start(t2, '')
    expect(timer.runningEntries.length).toBe(1)
    expect(timer.primaryEntry?.taskId).toBe(t2)
  })

  it('startAlongside keeps both running', async () => {
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    await timer.start(t1, '')
    await timer.startAlongside(t2, '')
    expect(timer.runningEntries.length).toBe(2)
    expect(timer.isTaskRunning(t1)).toBe(true)
    expect(timer.isTaskRunning(t2)).toBe(true)
  })

  it('two parallel timers each credit half wall-clock', async () => {
    vi.spyOn(Date, 'now')
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    ;(Date.now as any).mockReturnValue(0)
    await timer.start(t1, '')
    await timer.startAlongside(t2, '') // both start at t=0
    ;(Date.now as any).mockReturnValue(60_000) // 60s later
    expect(timer.liveCreditedFor(timer.runningEntries[0].id, 60_000)).toBe(30_000)
    expect(timer.liveCreditedFor(timer.runningEntries[1].id, 60_000)).toBe(30_000)
    expect(timer.totalLiveCreditedMs(60_000)).toBe(60_000)
    vi.restoreAllMocks()
  })

  it('solo time stays full, only overlap divides', async () => {
    vi.spyOn(Date, 'now')
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    ;(Date.now as any).mockReturnValue(0)
    await timer.start(t1, '') // A solo from t=0
    ;(Date.now as any).mockReturnValue(20_000)
    await timer.startAlongside(t2, '') // B joins at t=20s; A banks 20s
    ;(Date.now as any).mockReturnValue(40_000) // both run 20s at 0.5 => +10s each
    const aId = timer.runningEntries[0].id
    expect(timer.liveCreditedFor(aId, 40_000)).toBe(30_000)
    vi.restoreAllMocks()
  })

  it('startAlongside syncs the new entry sub-second phase to the primary entry (blinking colon stays in sync)', async () => {
    vi.spyOn(Date, 'now')
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    ;(Date.now as any).mockReturnValue(0)
    await timer.start(t1, '') // A solo from t=0
    ;(Date.now as any).mockReturnValue(20_500) // A has banked a sub-second remainder (500ms)
    await timer.startAlongside(t2, '')
    ;(Date.now as any).mockReturnValue(50_000)
    const [aId, bId] = timer.runningEntries.map((e) => e.id)
    const aMs = Math.round(timer.liveCreditedFor(aId, 50_000))
    const bMs = Math.round(timer.liveCreditedFor(bId, 50_000))
    expect(aMs % 1000).toBe(bMs % 1000)
    vi.restoreAllMocks()
  })

  it('stopAll closes every running timer', async () => {
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    await timer.start(t1, '')
    await timer.startAlongside(t2, '')
    await timer.stopAll()
    expect(timer.runningEntries.length).toBe(0)
  })

  it('stop(id) closes one entry and rebalances the rest to speed 1', async () => {
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()
    await timer.start(t1, '')
    await timer.startAlongside(t2, '')
    expect(timer.runningEntries.length).toBe(2)
    const idToStop = timer.runningEntries[0].id
    await timer.stop(idToStop)
    expect(timer.runningEntries.length).toBe(1)
    expect(timer.runningEntries[0].taskId).toBe(t2)
  })

  it('persistRunning banks credited durationMs for running entries without closing them', async () => {
    const nowSpy = vi.spyOn(Date, 'now')
    const t1 = await seedTask()
    const t2 = await seedTask()
    const timer = useTimerStore()

    // Both timers start at t=0
    nowSpy.mockReturnValue(0)
    await timer.start(t1, '')
    await timer.startAlongside(t2, '') // 2 parallel → speed 0.5 each

    // Advance 60 s
    nowSpy.mockReturnValue(60_000)

    // before persistRunning, repo durationMs is still 0 for both entries
    const repo = await getRepository()
    const beforePersist = await repo.getRunningEntries()
    expect(beforePersist[0].durationMs).toBe(0)
    expect(beforePersist[1].durationMs).toBe(0)

    // after persistRunning, each entry carries ~30 000 ms (half of 60s)
    await timer.persistRunning()
    const afterPersist = await repo.getRunningEntries()
    expect(afterPersist[0].durationMs).toBeCloseTo(30_000, -1)
    expect(afterPersist[1].durationMs).toBeCloseTo(30_000, -1)

    // Entries must still be open (endTime null)
    expect(afterPersist[0].endTime).toBeNull()
    expect(afterPersist[1].endTime).toBeNull()

    nowSpy.mockRestore()
  })
})

/**
 * Two devices, one database — the scenario entry ownership exists to make safe.
 *
 * Each "device" is its own pinia (its own timer store, its own device store)
 * over the one shared memory adapter, which is how a real desktop and a real
 * laptop see each other: only through the rows.
 */
describe('timer store — two devices, one database', () => {
  // A fixture instant, so nothing here depends on the real calendar.
  const BASE = Date.parse('2026-09-26T12:00:00.000Z')

  let repo: ReturnType<typeof createMemoryAdapter>
  // The spy is held behind two closures rather than as a typed field: naming
  // vitest's MockInstance for `Date.now` buys nothing and `vue-tsc` rejects the
  // obvious spelling of it.
  let setNow: (t: number) => void
  let restoreNow: () => void
  let piniaA: Pinia
  let piniaB: Pinia

  beforeEach(() => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(BASE)
    setNow = (t) => void nowSpy.mockReturnValue(t)
    restoreNow = () => void nowSpy.mockRestore()
    // The adapter's own clock has to follow the mocked one. `systemClock` is
    // `new Date().toISOString()`, which `vi.spyOn(Date, 'now')` does not reach —
    // so the heartbeats a non-owner extrapolates from would be stamped in the
    // real present while every other number in these tests lived in 2026.
    repo = createMemoryAdapter({ clock: { nowIso: () => new Date(Date.now()).toISOString() } })
    __setRepository(repo)
    localStorage.clear()
    piniaA = createPinia()
    piniaB = createPinia()
  })
  afterEach(() => restoreNow())

  /** Act as one of the two devices: its own stores, its own id. */
  function on(pinia: Pinia, deviceId: string) {
    setActivePinia(pinia)
    deviceAnswer = deviceId
    return useTimerStore()
  }

  /**
   * The desktop tracks X alone; the laptop then joins with Y, so from that
   * moment the wall clock is split two ways. Both devices beat once while both
   * timers exist, then again a minute later.
   */
  async function oneMinuteOfParallelTracking() {
    const [taskX, taskY] = await seedTwoTasks()

    const desktop = on(piniaA, 'device-a')
    await desktop.init()
    const x = await desktop.start(taskX, '')

    const laptop = on(piniaB, 'device-b')
    await laptop.init()
    const y = await laptop.startAlongside(taskY, '')

    // The desktop's beat, taken after Y exists. It owns everything it can see,
    // which is exactly the case a beat must still re-read for.
    on(piniaA, 'device-a')
    await desktop.persistRunning()

    setNow(BASE + 60_000)
    on(piniaA, 'device-a')
    await desktop.persistRunning()
    on(piniaB, 'device-b')
    await laptop.persistRunning()

    return { desktop, laptop, x, y }
  }

  it('never credits more than the wall clock that actually elapsed', async () => {
    // The billing invariant. Two devices banking the same overlap from their own
    // views of "how many timers are running" credits time nobody worked, and
    // this app writes invoices from these numbers.
    const { desktop, laptop, x, y } = await oneMinuteOfParallelTracking()

    const rows = await repo.getRunningEntries()
    const credited = rows.reduce((sum, r) => sum + r.durationMs, 0)
    expect(credited).toBeLessThanOrEqual(60_000)
    expect(rows.find((r) => r.id === x.id)!.durationMs).toBe(30_000)
    expect(rows.find((r) => r.id === y.id)!.durationMs).toBe(30_000)

    // ...and the other half of the requirement: neither device lost sight of the
    // timer running on the other one.
    expect(desktop.runningEntries).toHaveLength(2)
    expect(laptop.runningEntries).toHaveLength(2)
  })

  it("shows a foreign timer at the owner's speed, not at this device's own count", async () => {
    // Both devices must agree on one credited duration. The non-owner
    // extrapolates `duration_ms + (now - heartbeat_at) x speed`, so it only
    // lands on the owner's number if it uses the owner's speed — which it does
    // only once both devices read the same global running set.
    const { desktop, laptop, x } = await oneMinuteOfParallelTracking()

    // ten seconds past the last beat, at half rate: 30_000 + 5_000
    const at = BASE + 70_000
    expect(desktop.liveCreditedFor(x.id, at)).toBe(35_000)
    expect(laptop.liveCreditedFor(x.id, at)).toBe(35_000)
  })

  it('shows a timer that appeared on another device after this one had loaded', async () => {
    // The display half of the requirement, and the part a set-reconciling re-read
    // does not give you for free. The desktop had already loaded when the laptop
    // started Y, so Y arrives in the list with no local segment — and the beat
    // loop skips segment-less entries, which would leave it listed but frozen at
    // zero on screen forever.
    const { desktop, y } = await oneMinuteOfParallelTracking()

    expect(desktop.runningEntries.map((e) => e.id)).toContain(y.id)
    // the laptop's own value for Y at the same instants: 30_000 banked, then
    // extrapolated at the shared half rate
    expect(desktop.liveCreditedFor(y.id, BASE + 60_000)).toBe(30_000)
    expect(desktop.liveCreditedFor(y.id, BASE + 70_000)).toBe(35_000)
  })

  it("pauses the other device's timer from a second device, never opening a second entry", async () => {
    // One click of the transport on a freshly opened second device: the timers
    // are one shared set, so it shows the desktop's timer as running and the
    // click pauses it — rather than "resuming" the same task beside it, a
    // second open entry double-billing it.
    const [taskX] = await seedTwoTasks()
    // the desktop's timer, started before this laptop was ever opened
    await repo.startTimer(taskX, '', 'device-a')
    localStorage.clear() // a fresh laptop remembers nothing of its own

    const laptop = on(piniaB, 'device-b')
    const tasks = useTasksStore()
    await tasks.loadAll()
    await laptop.init()
    const controls = useTimerControls()

    await controls.toggle()

    expect(await repo.getRunningEntries()).toEqual([])
    const all = await repo.listEntries({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
    })
    expect(all.filter((e) => e.taskId === taskX)).toHaveLength(1)
  })

  it('stops banking an entry the other device has already stopped', async () => {
    const [taskX] = await seedTwoTasks()
    const desktop = on(piniaA, 'device-a')
    await desktop.init()
    const x = await desktop.start(taskX, '')

    // Stopping is deliberate and allowed from any device by design, and it
    // clears `owner_device_id`. The desktop's local copy still names itself
    // owner, and `set_entry_duration`'s "a finished entry has no owner and may
    // be corrected by anyone" carve-out then accepts its next beat.
    setNow(BASE + 10_000)
    await repo.stopTimer(x.id, 10_000)

    // twenty minutes of desktop beats against an entry that is already finished
    setNow(BASE + 20 * 60_000)
    on(piniaA, 'device-a')
    await desktop.persistRunning()
    await desktop.persistRunning()

    const stored = (await repo.listEntriesByTask(taskX)).find((e) => e.id === x.id)!
    expect(stored.durationMs).toBe(10_000)
    expect(stored.endTime).not.toBeNull()
    // and no phantom timer left counting up on screen for a stopped entry
    expect(desktop.runningEntries).toHaveLength(0)
  })

  it('forgets the segment of an entry that vanished from the running set', async () => {
    // The reconciliation drops a vanished id from the list AND deletes its
    // segment. Only the first half is visible through `runningEntries`, so this
    // measures the second: a left-behind segment leaks the map and stays
    // reachable by id, so anything
    // still holding that id — a popover row mid-render, a component that cached
    // it — keeps reading a clock that climbs forever for an entry that finished
    // ten seconds in.
    const [taskX] = await seedTwoTasks()
    const desktop = on(piniaA, 'device-a')
    await desktop.init()
    const x = await desktop.start(taskX, '')

    setNow(BASE + 10_000)
    await repo.stopTimer(x.id, 10_000) // finished on the other device

    setNow(BASE + 20 * 60_000)
    on(piniaA, 'device-a')
    await desktop.persistRunning() // the beat that reconciles it away

    expect(desktop.liveCreditedFor(x.id, BASE + 30 * 60_000)).toBe(0)
  })

  it('never publishes a running set older than the local switch that overtook it', async () => {
    // A beat reads the global running set across several awaits. The user
    // switching task inside that window leaves the beat holding a snapshot that
    // predates the switch, and publishing it resurrects the entry the switch had
    // just stopped — whose stale row still says `endTime: null`, so the banking
    // skip cannot catch it — and rewrites its banked duration from the stale
    // `duration_ms` of 0, through `set_entry_duration`'s "a finished entry may be
    // corrected by anyone" carve-out, so fifteen worked seconds become zero.
    const [taskX, taskY] = await seedTwoTasks()
    const desktop = on(piniaA, 'device-a')
    await desktop.init()
    const x = await desktop.start(taskX, '')

    setNow(BASE + 15_000)

    // Park the beat between its read and its publish. The rows resolve before the
    // gate, so what the beat wakes up holding is exactly the pre-switch snapshot —
    // the race, made deterministic instead of hoped for.
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realRead = repo.getRunningEntries.bind(repo)
    let parked = false
    const readSpy = vi.spyOn(repo, 'getRunningEntries').mockImplementation(async () => {
      const rows = await realRead()
      if (!parked) {
        parked = true
        await gate
      }
      return rows
    })

    const beat = desktop.persistRunning()
    await settleMicrotasks() // the beat is now on the gate, holding the old set
    const y = await desktop.start(taskY, '') // the user switches task
    release()
    await beat
    readSpy.mockRestore()

    // What the user worked on X, still stored.
    const storedX = (await repo.listEntriesByTask(taskX)).find((e) => e.id === x.id)!
    expect(storedX.durationMs).toBe(15_000)
    // The switch's own view of the running set survived the beat...
    expect(desktop.runningEntries.map((e) => e.id)).toEqual([y.id])
    // ...including Y's segment, so the widget keeps counting it up.
    expect(desktop.liveCreditedFor(y.id, BASE + 25_000)).toBe(10_000)
  })

  it('banks nothing when it skipped its publish, so an entry finished elsewhere keeps its duration', async () => {
    // The revision guard must skip the banking loop too, not only the publish.
    // A skipped beat that still banked would write every entry of a set it has
    // just decided is too old to trust, and that set can hold an entry another
    // device finished seconds ago, whose stale local copy still says
    // `endTime: null`, so the finished-entry skip cannot catch it. Ten stored
    // seconds would become five minutes through `set_entry_duration`'s "a
    // finished entry may be corrected by anyone" carve-out.
    const [taskX, taskY] = await seedTwoTasks()
    const desktop = on(piniaA, 'device-a')
    await desktop.init()
    const x = await desktop.start(taskX, '')
    const y = await desktop.startAlongside(taskY, '')

    // The other device finishes X ten seconds in. Nothing has re-read since, so
    // this device's copy of X still reads "running, owned by me".
    setNow(BASE + 10_000)
    await repo.stopTimer(x.id, 10_000)

    // Park every read, so the beat below sits between its own read and its
    // publish while the user's stop lands — the race, made deterministic.
    setNow(BASE + 600_000)
    let released = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = () => {
        released = true
        resolve()
      }
    })
    const realRead = repo.getRunningEntries.bind(repo)
    const readSpy = vi.spyOn(repo, 'getRunningEntries').mockImplementation(async () => {
      const rows = await realRead()
      if (!released) await gate
      return rows
    })

    const beat = desktop.persistRunning()
    await settleMicrotasks() // the beat is on the gate, holding the pre-stop set
    const stopping = desktop.stop(y.id) // the user stops Y inside that window
    await settleMicrotasks()
    release()
    await beat // skips its publish — and must skip its banking with it
    await stopping
    readSpy.mockRestore()

    const storedX = (await repo.listEntriesByTask(taskX)).find((e) => e.id === x.id)!
    expect(storedX.durationMs).toBe(10_000)
    expect(storedX.endTime).not.toBeNull()
    // and the user's own stop still recorded what they worked on Y
    const storedY = (await repo.listEntriesByTask(taskY)).find((e) => e.id === y.id)!
    expect(storedY.durationMs).toBe(300_000)
  })

  it('never publishes a set whose read outlived the switch it was launched inside', async () => {
    // The revision counter is bumped twice per local mutation: once when the
    // mutation opens, once after its local state has settled. This is the
    // interleaving that needs the *second* bump. The beat is launched from
    // inside `stopAll`, after the switch has banked and closed every entry it is
    // going to — so by the time the beat captures the revision, every *opening*
    // bump has already happened. Only the settled bumps still lie ahead, and
    // they are the whole reason the beat can tell that the set it read is now
    // history. Without them the beat publishes it: the switch's new entry is
    // reconciled out of the list, its segment deleted, and the closed entry is
    // resurrected as "running, mine, duration 0" and re-banked at zero through
    // `set_entry_duration`'s finished-entry carve-out, losing fifteen worked
    // seconds.
    const [taskX, taskY] = await seedTwoTasks()
    const desktop = on(piniaA, 'device-a')
    await desktop.init()
    const x = await desktop.start(taskX, '')

    setNow(BASE + 15_000)
    // The set as the beat's read will resolve it: taken before the switch, so X
    // still says "running, mine", with its fifteen seconds not yet banked.
    const preSwitch = await repo.getRunningEntries()

    let released = false
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = () => {
        released = true
        resolve()
      }
    })
    const realRead = repo.getRunningEntries.bind(repo)
    const readSpy = vi.spyOn(repo, 'getRunningEntries').mockImplementation(async () => {
      if (released) return realRead()
      await gate
      return preSwitch.map((r) => ({ ...r }))
    })

    let beat: Promise<void> | null = null
    const realStop = repo.stopTimer.bind(repo)
    const stopSpy = vi.spyOn(repo, 'stopTimer').mockImplementation(async (...args) => {
      const stopped = await realStop(...args)
      beat ??= desktop.persistRunning()
      // Let the beat get as far as its own read before the switch carries on,
      // so what it captured is the revision as of *this* point — after every
      // opening bump, before every settled one.
      await settleMicrotasks()
      return stopped
    })

    const y = await desktop.start(taskY, '') // the switch, start to finish
    stopSpy.mockRestore()
    release()
    await beat
    readSpy.mockRestore()

    // What the user worked on X, still stored.
    const storedX = (await repo.listEntriesByTask(taskX)).find((e) => e.id === x.id)!
    expect(storedX.durationMs).toBe(15_000)
    // ...and the switch's own entry survived the beat, segment and all.
    expect(desktop.runningEntries.map((e) => e.id)).toEqual([y.id])
    expect(desktop.liveCreditedFor(y.id, BASE + 25_000)).toBe(10_000)
  })

  describe('another device changes the running set while this one runs a timer', () => {
    /** The desktop runs X; the laptop, opened later, sees it. */
    async function desktopRunning() {
      const [taskX, taskY] = await seedTwoTasks()
      const desktop = on(piniaA, 'device-a')
      await desktop.init()
      const x = await desktop.start(taskX, '')
      const laptop = on(piniaB, 'device-b')
      await laptop.init()
      return { desktop, laptop, x, taskY }
    }

    it('shows a second timer the other device started, without waiting for a heartbeat', async () => {
      const { desktop, laptop, x, taskY } = await desktopRunning()
      const y = await laptop.startAlongside(taskY, '')

      on(piniaA, 'device-a')
      await desktop.discover()

      expect(desktop.runningEntries.map((e) => e.id)).toEqual([x.id, y.id])
    })

    it('drops a timer the other device stopped, without waiting for a heartbeat', async () => {
      const { desktop, laptop, taskY } = await desktopRunning()
      const y = await laptop.startAlongside(taskY, '')
      // learned of Y through its own heartbeat, so only the stop is news
      on(piniaA, 'device-a')
      await desktop.persistRunning()
      expect(desktop.runningEntries.map((e) => e.id)).toContain(y.id)

      setNow(BASE + 10_000)
      on(piniaB, 'device-b')
      await laptop.stop(y.id)
      on(piniaA, 'device-a')
      await desktop.discover()

      expect(desktop.runningEntries.map((e) => e.taskId)).not.toContain(taskY)
      expect(desktop.liveCreditedFor(y.id, BASE + 20_000)).toBe(0)
    })

    it('splits the clock from the moment it learns of the other timer', async () => {
      // The billing half. The desktop learns of Y through a download alone —
      // no heartbeat of its own in between — and must already bank at half
      // rate from then on, or a minute of wall clock is credited as ninety
      // seconds.
      const { desktop, laptop, x, taskY } = await desktopRunning()
      const y = await laptop.startAlongside(taskY, '')
      on(piniaA, 'device-a')
      await desktop.discover()

      setNow(BASE + 60_000)
      on(piniaA, 'device-a')
      await desktop.persistRunning()
      on(piniaB, 'device-b')
      await laptop.persistRunning()

      const rows = await repo.getRunningEntries()
      expect(rows.find((r) => r.id === x.id)!.durationMs).toBe(30_000)
      expect(rows.find((r) => r.id === y.id)!.durationMs).toBe(30_000)
    })

    it('never runs a download re-read and a heartbeat at the same time', async () => {
      const { desktop } = await desktopRunning()
      on(piniaA, 'device-a')
      let active = 0
      let maxActive = 0
      const read = repo.getRunningEntries.bind(repo)
      vi.spyOn(repo, 'getRunningEntries').mockImplementation(async () => {
        active++
        maxActive = Math.max(maxActive, active)
        await settleMicrotasks()
        try {
          return await read()
        } finally {
          active--
        }
      })
      const setDuration = vi.spyOn(repo, 'setEntryDuration')

      setNow(BASE + 15_000)
      await Promise.all([desktop.discover(), desktop.persistRunning(), desktop.discover()])

      expect(maxActive).toBe(1)
      // the heartbeat folded in behind a re-read still banked
      expect(setDuration).toHaveBeenCalled()
    })
  })
})
