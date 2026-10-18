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
})
