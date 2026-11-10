import { describe, it, expect } from 'vitest'
import { nextTick } from 'vue'
import { announce, announcements } from './announcer'

describe('announcer', () => {
  it('the same message twice is read twice', async () => {
    announce('Timer stopped')
    await nextTick()
    expect(announcements.value.polite).toBe('Timer stopped')

    // A live region reads a change of its text: the same text set again is no
    // change. Cleared first, it is one.
    announce('Timer stopped')
    expect(announcements.value.polite).toBe('')
    await nextTick()
    expect(announcements.value.polite).toBe('Timer stopped')
  })

  it('keeps polite and assertive messages apart', async () => {
    announce('Saved', 'polite')
    announce('Could not save', 'assertive')
    await nextTick()
    expect(announcements.value).toEqual({ polite: 'Saved', assertive: 'Could not save' })
  })

  it('reads the latest of two messages sent at once', async () => {
    announce('first')
    announce('second')
    await nextTick()
    expect(announcements.value.polite).toBe('second')
  })
})
