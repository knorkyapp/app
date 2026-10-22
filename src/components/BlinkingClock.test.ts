import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import BlinkingClock from './BlinkingClock.vue'

function clock(ms: number) {
  const w = mount(BlinkingClock, { props: { ms } })
  const colon = w.find('[data-test="clock-colon"]')
  return { text: w.text(), colon: colon.exists() ? colon : null }
}

describe('BlinkingClock', () => {
  it('shows the bare seconds under a minute, with no colon', () => {
    const c = clock(45_000)
    expect(c.text).toBe('45s')
    expect(c.colon).toBeNull()
  })

  /** A space is narrower than a colon: swapping one for the other made the
   *  minutes jump sideways every half second. */
  it('keeps the colon in place while it blinks, so the width never changes', () => {
    for (const ms of [3_600_000, 3_600_400, 3_600_800]) {
      const c = clock(ms)
      expect(c.text).toBe('1:00')
      expect(c.colon?.text()).toBe(':')
    }
  })

  it('hides the colon for the second half of each second', () => {
    expect(clock(3_600_400).colon?.classes()).not.toContain('off')
    expect(clock(3_600_800).colon?.classes()).toContain('off')
  })
})
