// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ANNOUNCE_DELAY_MS, announce, announcements } from './announcer'

describe('announcer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('leaves the region empty until the delay has passed', () => {
    announce('Break started')
    expect(announcements.value.polite).toBe('')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS - 1)
    expect(announcements.value.polite).toBe('')
    vi.advanceTimersByTime(1)
    expect(announcements.value.polite).toBe('Break started')
  })

  it('the same message twice is read twice', () => {
    announce('Timer stopped')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(announcements.value.polite).toBe('Timer stopped')

    // A live region reads a change of its text: the same text set again is no
    // change. Empty for a while first, it is one.
    announce('Timer stopped')
    expect(announcements.value.polite).toBe('')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(announcements.value.polite).toBe('Timer stopped')
  })

  it('keeps polite and assertive messages apart', () => {
    announce('Saved', 'polite')
    announce('Could not save', 'assertive')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(announcements.value).toEqual({ polite: 'Saved', assertive: 'Could not save' })
  })

  it('reads a newer message sent within the delay, not the older one', () => {
    announce('first')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS / 2)
    announce('second')
    // the first one's time is up, but it was overtaken
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS / 2)
    expect(announcements.value.polite).toBe('')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS / 2)
    expect(announcements.value.polite).toBe('second')
  })
})
