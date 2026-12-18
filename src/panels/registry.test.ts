// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ISSUES_PANEL_ID, NOTES_PANEL_ID, PANEL_REGISTRY, resolvePanel } from './registry'

describe('panel registry', () => {
  it('resolves the issues panel', () => {
    const def = resolvePanel('issues')
    expect(def).not.toBeNull()
    expect(def?.id).toBe('issues')
    expect(def?.fullRoute).toBe('/issues')
    expect(def?.titleKey).toBe('issues.title')
    // the browser reaches the trackers through the account
    expect(def?.desktopOnly).toBeFalsy()
    expect(def?.component).toBeTruthy()
  })

  it('exports the issues panel id for callers that toggle it directly', () => {
    expect(ISSUES_PANEL_ID).toBe('issues')
  })

  it('resolves the notes panel, whose full page is the notes page', () => {
    const def = resolvePanel(NOTES_PANEL_ID)
    expect(def?.id).toBe('notes')
    expect(def?.fullRoute).toBe('/notes')
    expect(def?.titleKey).toBe('notes.title')
    expect(def?.desktopOnly).toBeFalsy()
  })

  it('returns null for an unknown id', () => {
    expect(resolvePanel('nope')).toBeNull()
  })

  it('returns null for a non-string id', () => {
    // vue-router gives string | string[] | null for a query value
    expect(resolvePanel(undefined)).toBeNull()
    expect(resolvePanel(null)).toBeNull()
    expect(resolvePanel(['issues'])).toBeNull()
  })

  it('keys every definition by its own id', () => {
    for (const [key, def] of Object.entries(PANEL_REGISTRY)) expect(def.id).toBe(key)
  })
})
