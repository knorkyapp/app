// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useWorkingDaysStore } from './workingDays'

describe('workingDaysStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('starts every month from Monday to Friday', () => {
    const june = useWorkingDaysStore().workingDaysOf('2026-06')
    expect(june.size).toBe(22)
    expect(june.has('2026-06-01')).toBe(true) // a Monday
    expect(june.has('2026-06-06')).toBe(false) // a Saturday
  })

  it('keeps each month’s changes apart', async () => {
    const w = useWorkingDaysStore()
    await w.toggle('2026-06-01')
    await w.toggle('2026-07-04')
    expect(w.workingDaysOf('2026-06').has('2026-06-01')).toBe(false)
    expect(w.workingDaysOf('2026-07').has('2026-07-04')).toBe(true)
    expect(w.workingDaysOf('2026-07').has('2026-07-01')).toBe(true)
    expect(w.workingDaysOf('2026-06').size).toBe(21)
    // a tap back undoes it
    await w.toggle('2026-06-01')
    expect(w.workingDaysOf('2026-06').has('2026-06-01')).toBe(true)
  })

  it('saves each change, so a later load finds it', async () => {
    await useWorkingDaysStore().toggle('2026-06-06')
    const saved = await (await getRepository()).listWorkingDays()
    expect(saved.map((d) => [d.day, d.working])).toEqual([['2026-06-06', true]])

    setActivePinia(createPinia())
    const fresh = useWorkingDaysStore()
    expect(fresh.workingDaysOf('2026-06').has('2026-06-06')).toBe(false) // not loaded yet
    await fresh.load()
    expect(fresh.workingDaysOf('2026-06').has('2026-06-06')).toBe(true)
  })

  it('shows a day changed on another device once it loads again', async () => {
    const w = useWorkingDaysStore()
    await w.load()
    // what sync writes into this device's database
    await (await getRepository()).setWorkingDay('2026-06-01', false)
    expect(w.workingDaysOf('2026-06').has('2026-06-01')).toBe(true)
    await w.load()
    expect(w.workingDaysOf('2026-06').has('2026-06-01')).toBe(false)
  })

  it('gives a day an own time, which makes it a working day', async () => {
    const w = useWorkingDaysStore()
    await w.setOwnTime('2026-06-06', 240) // a Saturday
    expect(w.workingDaysOf('2026-06').has('2026-06-06')).toBe(true)
    expect(w.ownTimesOf('2026-06')).toEqual(new Map([['2026-06-06', 240 * 60_000]]))
    expect(w.ownMinutesOn('2026-06-06')).toBe(240)
    const saved = await (await getRepository()).listWorkingDays()
    expect(saved.map((d) => [d.day, d.working, d.minutes])).toEqual([['2026-06-06', true, 240]])
  })

  it('takes the own time away again, leaving a working day', async () => {
    const w = useWorkingDaysStore()
    await w.setOwnTime('2026-06-01', 240)
    await w.setOwnTime('2026-06-01', null)
    expect(w.ownTimesOf('2026-06').size).toBe(0)
    expect(w.workingDaysOf('2026-06').has('2026-06-01')).toBe(true)
  })

  it('forgets the own time when the day is tapped off', async () => {
    const w = useWorkingDaysStore()
    await w.setOwnTime('2026-06-01', 240)
    await w.toggle('2026-06-01')
    expect(w.workingDaysOf('2026-06').has('2026-06-01')).toBe(false)
    expect(w.ownMinutesOn('2026-06-01')).toBeNull()
    await w.toggle('2026-06-01')
    expect(w.ownTimesOf('2026-06').size).toBe(0)
  })

  it('shows the day as it was when its own time could not be saved', async () => {
    const w = useWorkingDaysStore()
    await expect(w.setOwnTime('2026-06-01', 0)).rejects.toThrow()
    expect(w.ownTimesOf('2026-06').size).toBe(0)
  })

  it('loads own times written on another device', async () => {
    await (await getRepository()).setWorkingDay('2026-06-02', true, 90)
    const w = useWorkingDaysStore()
    await w.load()
    expect(w.ownMinutesOn('2026-06-02')).toBe(90)
  })
})
