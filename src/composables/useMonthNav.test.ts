import { describe, it, expect } from 'vitest'
import { useMonthNav } from './useMonthNav'

// Sat 17 Oct 2026
const now = () => new Date(2026, 9, 17, 9, 0)

describe('useMonthNav', () => {
  it('starts on this month', () => {
    const nav = useMonthNav(now)
    expect(nav.month.value).toEqual(new Date(2026, 9, 1))
    expect(nav.isCurrent.value).toBe(true)
    expect(nav.canForward.value).toBe(false)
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

  it('goes forward no further than this month', () => {
    const nav = useMonthNav(now)
    nav.back()
    nav.forward()
    nav.forward()
    expect(nav.isCurrent.value).toBe(true)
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
