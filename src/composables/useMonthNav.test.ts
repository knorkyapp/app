// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { useMonthNav } from './useMonthNav'

// Sat 17 Oct 2026
const now = () => new Date(2026, 9, 17, 9, 0)

describe('useMonthNav', () => {
  it('starts on this month', () => {
    const nav = useMonthNav(now)
    expect(nav.month.value).toEqual(new Date(2026, 9, 1))
    expect(nav.isCurrent.value).toBe(true)
    expect(nav.isPast.value).toBe(false)
    expect(nav.canForward.value).toBe(true)
  })

  it('goes back three months at most', () => {
    const nav = useMonthNav(now)
    nav.back()
    nav.back()
    nav.back()
    expect(nav.month.value).toEqual(new Date(2026, 6, 1))
    expect(nav.canBack.value).toBe(false)
    nav.back()
    expect(nav.month.value).toEqual(new Date(2026, 6, 1))
  })

  it('goes forward one month past this one, and no further', () => {
    const nav = useMonthNav(now)
    nav.back()
    nav.forward()
    nav.forward()
    nav.forward()
    expect(nav.month.value).toEqual(new Date(2026, 10, 1))
    expect(nav.isCurrent.value).toBe(false)
    expect(nav.isPast.value).toBe(false)
    expect(nav.canForward.value).toBe(false)
  })

  it('calls only a month before this one past', () => {
    const nav = useMonthNav(now)
    nav.back()
    expect(nav.isPast.value).toBe(true)
  })

  it('crosses into the next year', () => {
    const nav = useMonthNav(() => new Date(2026, 11, 5))
    nav.forward()
    expect(nav.month.value).toEqual(new Date(2027, 0, 1))
  })

  it('crosses into the year before', () => {
    const nav = useMonthNav(() => new Date(2027, 0, 5))
    nav.back()
    expect(nav.month.value).toEqual(new Date(2026, 11, 1))
  })

  it('jumps back to this month in one step', () => {
    const nav = useMonthNav(now)
    nav.back()
    nav.back()
    nav.toCurrent()
    expect(nav.isCurrent.value).toBe(true)
  })
})
