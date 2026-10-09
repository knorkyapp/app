import { describe, it, expect } from 'vitest'
import type { Clock, IdGen, Repository } from './Repository'

/** Break storage, run against both adapters: they must not drift apart. */
export function breaksContract(
  name: string,
  createRepo: (deps?: { clock?: Clock; ids?: IdGen }) => Repository,
): void {
  function fixtures() {
    let t = Date.parse('2026-10-09T12:00:00.000Z')
    const clock: Clock = { nowIso: () => new Date(t).toISOString() }
    let n = 0
    const ids: IdGen = { next: () => `b-${++n}` }
    return { repo: createRepo({ clock, ids }), advance: (ms: number) => (t += ms) }
  }
  const MIN = 60_000
  const DAY = ['2026-10-09T00:00:00.000Z', '2026-10-10T00:00:00.000Z'] as const

  describe(`${name} — breaks`, () => {
    it('starts a running break owned by the device, then ends it', async () => {
      const { repo, advance } = fixtures()
      const b = await repo.startBreak('dev-1', '')
      expect(b).toMatchObject({
        startTime: '2026-10-09T12:00:00.000Z',
        endTime: null,
        note: '',
        ownerDeviceId: 'dev-1',
      })
      expect(await repo.runningBreak()).toEqual(b)
      advance(30 * MIN)
      const ended = await repo.endBreak(b.id, '2026-10-09T12:30:00.000Z')
      expect(ended.endTime).toBe('2026-10-09T12:30:00.000Z')
      expect(await repo.runningBreak()).toBeNull()
      expect((await repo.latestFinishedBreak())?.id).toBe(b.id)
    })

    it('adds a finished break with past times, even while one runs', async () => {
      const { repo, advance } = fixtures()
      advance(60 * MIN)
      const running = await repo.startBreak('dev-1', '')
      const b = await repo.addBreak(
        'dev-2',
        '2026-10-09T12:10:00.000Z',
        '2026-10-09T12:40:00.000Z',
        '',
      )
      expect(b).toMatchObject({
        startTime: '2026-10-09T12:10:00.000Z',
        endTime: '2026-10-09T12:40:00.000Z',
        ownerDeviceId: 'dev-2',
      })
      expect((await repo.runningBreak())?.id).toBe(running.id)
      expect((await repo.latestFinishedBreak())?.id).toBe(b.id)
    })

    it('refuses an added break that ends before it starts or in the future', async () => {
      const { repo } = fixtures()
      await expect(
        repo.addBreak('dev-1', '2026-10-09T11:00:00.000Z', '2026-10-09T11:00:00.000Z', ''),
      ).rejects.toThrow('endTime must be after startTime')
      await expect(
        repo.addBreak('dev-1', '2026-10-09T11:00:00.000Z', '2026-10-09T12:00:00.001Z', ''),
      ).rejects.toThrow('endTime must not be in the future')
      expect(await repo.listBreaks(...DAY)).toEqual([])
    })

    it('refuses a second running break', async () => {
      const { repo } = fixtures()
      await repo.startBreak('dev-1', '')
      await expect(repo.startBreak('dev-2', '')).rejects.toThrow('a break is already running')
    })

    it('refuses an end that is not after the start', async () => {
      const { repo } = fixtures()
      const b = await repo.startBreak('dev-1', '')
      await expect(repo.endBreak(b.id, b.startTime)).rejects.toThrow(
        'endTime must be after startTime',
      )
    })

    it('keeps an end once set: a second end is refused', async () => {
      const { repo, advance } = fixtures()
      const b = await repo.startBreak('dev-1', '')
      advance(30 * MIN)
      await repo.endBreak(b.id, '2026-10-09T12:30:00.000Z')
      await expect(repo.endBreak(b.id, '2026-10-09T12:40:00.000Z')).rejects.toThrow(
        'is not running',
      )
      expect((await repo.latestFinishedBreak())?.endTime).toBe('2026-10-09T12:30:00.000Z')
    })

    it('refuses to reopen a finished break', async () => {
      const { repo, advance } = fixtures()
      const b = await repo.startBreak('dev-1', '')
      advance(30 * MIN)
      await repo.endBreak(b.id, '2026-10-09T12:30:00.000Z')
      await expect(
        repo.updateBreak(b.id, { startTime: b.startTime, endTime: null, note: '' }),
      ).rejects.toThrow('a finished break cannot be reopened')
    })

    it('updates times and note, and refuses a start in the future', async () => {
      const { repo, advance } = fixtures()
      const b = await repo.startBreak('dev-1', '')
      advance(60 * MIN)
      const edited = await repo.updateBreak(b.id, {
        startTime: '2026-10-09T12:05:00.000Z',
        endTime: '2026-10-09T12:20:00.000Z',
        note: 'lunch',
      })
      expect(edited).toMatchObject({
        startTime: '2026-10-09T12:05:00.000Z',
        endTime: '2026-10-09T12:20:00.000Z',
        note: 'lunch',
      })
      await expect(
        repo.updateBreak(b.id, { startTime: '2026-10-09T14:00:00.000Z', endTime: null, note: '' }),
      ).rejects.toThrow('startTime must not be in the future')
    })

    it('soft-deletes: a deleted break is neither running, latest nor listed', async () => {
      const { repo } = fixtures()
      const b = await repo.startBreak('dev-1', '')
      await repo.deleteBreak(b.id)
      expect(await repo.runningBreak()).toBeNull()
      expect(await repo.latestFinishedBreak()).toBeNull()
      expect(await repo.listBreaks(...DAY)).toEqual([])
    })

    it('lists every break that overlaps the range, a running one included', async () => {
      const { repo, advance } = fixtures()
      // 12:00–12:30, cut in half by a range starting at 12:15
      const a = await repo.startBreak('dev-1', '')
      advance(30 * MIN)
      await repo.endBreak(a.id, '2026-10-09T12:30:00.000Z')
      // 13:00–13:10
      advance(30 * MIN)
      const b = await repo.startBreak('dev-1', '')
      advance(10 * MIN)
      await repo.endBreak(b.id, '2026-10-09T13:10:00.000Z')
      // 14:00, still running
      advance(50 * MIN)
      const c = await repo.startBreak('dev-1', '')

      const ids = (from: string, to: string) =>
        repo.listBreaks(from, to).then((l) => l.map((x) => x.id))
      expect(await ids('2026-10-09T12:15:00.000Z', DAY[1])).toEqual([a.id, b.id, c.id])
      expect(await ids('2026-10-09T12:30:00.000Z', '2026-10-09T13:00:00.000Z')).toEqual([])
      expect(await ids('2026-10-09T13:05:00.000Z', '2026-10-09T13:06:00.000Z')).toEqual([b.id])
    })
  })
}
