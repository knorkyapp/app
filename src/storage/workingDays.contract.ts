import { describe, it, expect } from 'vitest'
import type { Clock, IdGen, Repository } from './Repository'

/** Working-day storage, run against both adapters: they must not drift apart. */
export function workingDaysContract(
  name: string,
  createRepo: (deps?: { clock?: Clock; ids?: IdGen }) => Repository,
): void {
  function fixtures() {
    let t = Date.parse('2026-10-09T12:00:00.000Z')
    const clock: Clock = { nowIso: () => new Date(t).toISOString() }
    let n = 0
    const ids: IdGen = { next: () => `w-${++n}` }
    return { repo: createRepo({ clock, ids }), advance: (ms: number) => (t += ms) }
  }

  describe(`${name} — working days`, () => {
    it('has no changed days to begin with', async () => {
      expect(await fixtures().repo.listWorkingDays()).toEqual([])
    })

    it('keeps each changed day, listed by day', async () => {
      const { repo } = fixtures()
      await repo.setWorkingDay('2026-10-10', true)
      await repo.setWorkingDay('2026-10-05', false)
      const days = await repo.listWorkingDays()
      expect(days.map((d) => [d.day, d.working])).toEqual([
        ['2026-10-05', false],
        ['2026-10-10', true],
      ])
      expect(days[0]).toMatchObject({
        createdAt: '2026-10-09T12:00:00.000Z',
        updatedAt: '2026-10-09T12:00:00.000Z',
        deletedAt: null,
      })
    })

    it('changes a day in its own row, not a new one', async () => {
      const { repo, advance } = fixtures()
      const first = await repo.setWorkingDay('2026-10-05', false)
      advance(60_000)
      const back = await repo.setWorkingDay('2026-10-05', true)
      expect(back.id).toBe(first.id)
      expect(back).toMatchObject({ working: true, updatedAt: '2026-10-09T12:01:00.000Z' })
      expect(await repo.listWorkingDays()).toHaveLength(1)
    })

    it('leaves a day alone when it already is what was asked', async () => {
      const { repo, advance } = fixtures()
      await repo.setWorkingDay('2026-10-05', false)
      advance(60_000)
      const same = await repo.setWorkingDay('2026-10-05', false)
      expect(same.updatedAt).toBe('2026-10-09T12:00:00.000Z')
    })

    it('has no own time on a day unless one is given', async () => {
      const { repo } = fixtures()
      expect((await repo.setWorkingDay('2026-10-05', true)).minutes).toBeNull()
    })

    it('keeps the own time of a working day, and changes it in the same row', async () => {
      const { repo, advance } = fixtures()
      const first = await repo.setWorkingDay('2026-10-05', true, 240)
      expect(first).toMatchObject({ working: true, minutes: 240 })
      advance(60_000)
      const changed = await repo.setWorkingDay('2026-10-05', true, 90)
      expect(changed).toMatchObject({ id: first.id, minutes: 90 })
      expect(changed.updatedAt).toBe('2026-10-09T12:01:00.000Z')
      expect((await repo.listWorkingDays()).map((d) => d.minutes)).toEqual([90])
    })

    it('drops the own time when the day is switched without one', async () => {
      const { repo } = fixtures()
      await repo.setWorkingDay('2026-10-05', true, 240)
      expect((await repo.setWorkingDay('2026-10-05', true)).minutes).toBeNull()
      await repo.setWorkingDay('2026-10-06', true, 240)
      expect(await repo.setWorkingDay('2026-10-06', false)).toMatchObject({
        working: false,
        minutes: null,
      })
    })

    it('refuses an own time on a day off, or one outside a day', async () => {
      const { repo } = fixtures()
      await expect(repo.setWorkingDay('2026-10-05', false, 60)).rejects.toThrow()
      await expect(repo.setWorkingDay('2026-10-05', true, 0)).rejects.toThrow()
      await expect(repo.setWorkingDay('2026-10-05', true, 1441)).rejects.toThrow()
      await expect(repo.setWorkingDay('2026-10-05', true, 1.5)).rejects.toThrow()
      expect(await repo.listWorkingDays()).toEqual([])
    })

    it('refuses a day that is not a date', async () => {
      const { repo } = fixtures()
      await expect(repo.setWorkingDay('2026-10', true)).rejects.toThrow()
      await expect(repo.setWorkingDay('2026-02-30', true)).rejects.toThrow()
      expect(await repo.listWorkingDays()).toEqual([])
    })
  })
}
