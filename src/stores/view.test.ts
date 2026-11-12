// @vitest-environment node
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
})
