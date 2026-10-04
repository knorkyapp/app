import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingKey } from '@/config/app'
import { watchSessionInOtherTabs } from './webStorage'

const SESSION_KEY = settingKey('web.session')

/** What the browser does in this tab when another tab writes the key. */
function otherTabWrites(subject: string | null, key: string | null = SESSION_KEY): void {
  const oldValue = localStorage.getItem(SESSION_KEY)
  if (subject === null) localStorage.removeItem(SESSION_KEY)
  else localStorage.setItem(SESSION_KEY, JSON.stringify({ subject, refreshToken: Math.random() }))
  window.dispatchEvent(
    new StorageEvent('storage', {
      key,
      oldValue,
      newValue: localStorage.getItem(SESSION_KEY),
      storageArea: localStorage,
    }),
  )
}

describe('watchSessionInOtherTabs', () => {
  let stop: () => void = () => undefined
  const changed = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    changed.mockReset()
  })
  afterEach(() => stop())

  it('reports a sign-in in another tab', () => {
    stop = watchSessionInOtherTabs(changed)
    otherTabWrites('alice')
    expect(changed).toHaveBeenCalledOnce()
  })

  it('reports a sign-out in another tab', () => {
    otherTabWrites('alice')
    stop = watchSessionInOtherTabs(changed)
    otherTabWrites(null)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('reports a switch to another account', () => {
    otherTabWrites('alice')
    stop = watchSessionInOtherTabs(changed)
    otherTabWrites('bob')
    expect(changed).toHaveBeenCalledOnce()
  })

  it('ignores a token refresh, which rewrites the same account', () => {
    otherTabWrites('alice')
    stop = watchSessionInOtherTabs(changed)
    otherTabWrites('alice')
    otherTabWrites('alice')
    expect(changed).not.toHaveBeenCalled()
  })

  it('ignores other keys', () => {
    stop = watchSessionInOtherTabs(changed)
    localStorage.setItem('unrelated', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated', newValue: '1' }))
    expect(changed).not.toHaveBeenCalled()
  })

  it('reports a cleared storage that took the session with it', () => {
    otherTabWrites('alice')
    stop = watchSessionInOtherTabs(changed)
    localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(changed).toHaveBeenCalledOnce()
  })

  it('stops reporting once stopped', () => {
    stop = watchSessionInOtherTabs(changed)
    stop()
    otherTabWrites('alice')
    expect(changed).not.toHaveBeenCalled()
  })
})
