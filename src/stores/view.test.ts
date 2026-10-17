import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useViewStore } from './view'

describe('viewStore', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('defaults to no client selected and all projects', () => {
    const v = useViewStore()
    expect(v.selectedClientId).toBeNull()
    expect(v.selectedProjectId).toBe('all')
  })

  it('selecting a client resets the project filter', () => {
    const v = useViewStore()
    v.selectProject('p1')
    expect(v.selectedProjectId).toBe('p1')

    v.selectClient('c1')
    expect(v.selectedClientId).toBe('c1')
    expect(v.selectedProjectId).toBe('all')
  })

  it('selectWorkspace sets selectedWorkspaceId', () => {
    const v = useViewStore()
    expect(v.selectedWorkspaceId).toBeNull()

    v.selectWorkspace('w1')
    expect(v.selectedWorkspaceId).toBe('w1')

    v.selectWorkspace(null)
    expect(v.selectedWorkspaceId).toBeNull()
  })

  it('selectLooseProject sets selectedLooseProjectId and clears selectedClientId', () => {
    const v = useViewStore()
    v.selectClient('c1')
    expect(v.selectedClientId).toBe('c1')

    v.selectLooseProject('p1')
    expect(v.selectedLooseProjectId).toBe('p1')
    expect(v.selectedClientId).toBeNull()
    expect(v.selectedProjectId).toBe('all')
  })

  it('selectClient clears selectedLooseProjectId', () => {
    const v = useViewStore()
    v.selectLooseProject('p1')
    expect(v.selectedLooseProjectId).toBe('p1')

    v.selectClient('c1')
    expect(v.selectedClientId).toBe('c1')
    expect(v.selectedLooseProjectId).toBeNull()
  })
  it('toggles and clears collapsed groups', () => {
    const v = useViewStore()
    expect(v.collapsedGroups.size).toBe(0)

    v.toggleGroup('t1')
    expect(v.collapsedGroups.has('t1')).toBe(true)
    v.toggleGroup('t1')
    expect(v.collapsedGroups.has('t1')).toBe(false)

    v.toggleGroup('t2')
    v.expandGroup('t2')
    expect(v.collapsedGroups.has('t2')).toBe(false)
  })

  describe('working days', () => {
    it('starts every month from Monday to Friday', () => {
      const v = useViewStore()
      const june = v.workingDaysOf('2026-06')
      expect(june.size).toBe(22)
      expect(june.has('2026-06-01')).toBe(true) // a Monday
      expect(june.has('2026-06-06')).toBe(false) // a Saturday
    })

    it('keeps each month’s picks apart, for as long as the session lasts', () => {
      const v = useViewStore()
      v.toggleWorkingDay('2026-06-01')
      v.toggleWorkingDay('2026-07-04')
      expect(v.workingDaysOf('2026-06').has('2026-06-01')).toBe(false)
      expect(v.workingDaysOf('2026-07').has('2026-07-04')).toBe(true)
      expect(v.workingDaysOf('2026-07').has('2026-07-01')).toBe(true)
      // a tap back undoes it
      v.toggleWorkingDay('2026-06-01')
      expect(v.workingDaysOf('2026-06').has('2026-06-01')).toBe(true)
    })
  })
})
