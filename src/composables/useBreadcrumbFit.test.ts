// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Crumb } from '@/stores/breadcrumbs'
import { levelsOf, trailAt, withoutTitleBar } from './useBreadcrumbFit'

const crumbs = (...labels: string[]): Crumb[] =>
  labels.map((label, i) => (i < labels.length - 1 ? { label, to: `/${i}` } : { label }))
const labels = (list: Crumb[]) => list.map((c) => c.label)

describe('trailAt', () => {
  const four = crumbs('Clients', 'Acme', 'Dashboard', 'October')

  it('shows every crumb at level 0', () => {
    expect(trailAt(four, 0)).toEqual({ before: four, hidden: [], after: [] })
  })

  it('keeps the first and the last two at level 1, the middle behind the "…"', () => {
    const t = trailAt(four, 1)
    expect(labels(t.before)).toEqual(['Clients'])
    expect(labels(t.hidden)).toEqual(['Acme'])
    expect(labels(t.after)).toEqual(['Dashboard', 'October'])
  })

  it('keeps only the page at level 2', () => {
    const t = trailAt(four, 2)
    expect(t.before).toEqual([])
    expect(labels(t.hidden)).toEqual(['Clients', 'Acme', 'Dashboard'])
    expect(labels(t.after)).toEqual(['October'])
  })
})

describe('levelsOf', () => {
  it('skips the levels that would hide nothing', () => {
    expect(levelsOf(1)).toEqual([0])
    expect(levelsOf(3)).toEqual([0, 2]) // first + last two is all three
    expect(levelsOf(4)).toEqual([0, 1, 2])
  })
})

describe('withoutTitleBar', () => {
  it("leaves out what the phone's title bar names, but never the page", () => {
    const trail: Crumb[] = [
      { label: 'Clients', to: '/clients', inTitleBar: true },
      { label: 'Acme', to: '/', inTitleBar: true },
      { label: 'Dashboard' },
    ]
    expect(labels(withoutTitleBar(trail))).toEqual(['Dashboard'])
    expect(labels(withoutTitleBar(trail.slice(0, 2)))).toEqual(['Acme'])
  })
})
