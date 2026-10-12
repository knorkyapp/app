import { describe, it, expect } from 'vitest'
import { COMPACT_BELOW, FLOAT_BELOW, playerBox, topBarFit } from './useTitleBarPlayerBox'

// A 1440px window: the logo ends at 103, the right-hand controls start at
// 1220, the page's content column runs 253–1380, so the page (880px, centred)
// runs 376.5–1256.5.
const wide = {
  contentLeft: 253,
  contentRight: 1380,
  barWidth: 1440,
  leftEnd: 103,
  rightStart: 1220,
}

describe('playerBox', () => {
  it("is the page's own box, so its edges line up with the page's", () => {
    const box = playerBox({ ...wide, rightStart: 1400 })
    expect(box.left).toBe(376.5)
    expect(box.right).toBe(1440 - 1256.5)
  })

  it('is the whole column when that is narrower than a page', () => {
    const box = playerBox({ ...wide, contentRight: 900, rightStart: 1400 })
    expect(box.left).toBe(253)
    expect(box.right).toBe(1440 - 900)
  })

  it('stops short of the right-hand controls', () => {
    // the page would end at 1256.5, under the controls; 16px is kept clear
    expect(playerBox(wide).right).toBe(1440 - (1220 - 16))
  })

  it('starts clear of the logo', () => {
    expect(playerBox({ ...wide, leftEnd: 400 }).left).toBe(416)
  })
})

describe('topBarFit', () => {
  it('shows the running task and the labelled total when there is room', () => {
    expect(topBarFit(COMPACT_BELOW)).toBe('full')
  })
  it('drops the words from the total first', () => {
    expect(topBarFit(COMPACT_BELOW - 1)).toBe('compact')
    expect(topBarFit(FLOAT_BELOW)).toBe('compact')
  })
  it('floats the running task when even that does not fit', () => {
    expect(topBarFit(FLOAT_BELOW - 1)).toBe('float')
    expect(topBarFit(0)).toBe('float')
  })
})
