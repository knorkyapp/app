import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import RunningDots from './RunningDots.vue'

// i18n is installed for every mount by vitest.setup.ts
const dotsFor = (count: number) =>
  mount(RunningDots, { props: { count } }).findAll('[data-test="running-dot"]')

describe('RunningDots', () => {
  it('draws one dot per task running alongside', () => {
    expect(dotsFor(2)).toHaveLength(2)
  })

  it('marks each dot with a plus: one more task on top of this one', () => {
    for (const dot of dotsFor(3)) {
      expect(dot.find('svg.lucide-plus').exists()).toBe(true)
      expect(dot.find('svg').attributes('aria-hidden')).toBe('true')
    }
  })

  it('draws nothing for none', () => {
    const w = mount(RunningDots, { props: { count: 0 } })
    expect(w.find('[data-test="running-dots"]').exists()).toBe(false)
  })

  it('marks a paused group, and names it paused', () => {
    const w = mount(RunningDots, { props: { count: 2, paused: true } })
    const box = w.find('[data-test="running-dots"]')
    expect(box.classes()).toContain('paused')
    expect(box.attributes('aria-label')).toBe('3 paused')
    expect(w.findAll('[data-test="running-dot"]')).toHaveLength(2)
  })

  it('a running group is not marked paused', () => {
    const w = mount(RunningDots, { props: { count: 1 } })
    expect(w.find('[data-test="running-dots"]').classes()).not.toContain('paused')
  })

  it('stops at five', () => {
    expect(dotsFor(8)).toHaveLength(5)
  })

  // The box is the half circle of the pill's round end: width r, height 2r,
  // centre on its left edge. In box units (r = 1) each dot is 1 from it.
  it('puts every dot on the round end, clockwise from the top', () => {
    const points = dotsFor(5).map((d) => {
      const style = d.attributes('style')!
      const pct = (name: string) => parseFloat(style.match(new RegExp(`${name}: ([\\d.]+)%`))![1])
      return { x: pct('left') / 100, y: (pct('top') / 100) * 2 }
    })
    for (const { x, y } of points) {
      expect(Math.hypot(x, y - 1)).toBeCloseTo(1, 5)
    }
    const ys = points.map((p) => p.y)
    expect(ys).toEqual([...ys].sort((a, b) => a - b))
  })
})
