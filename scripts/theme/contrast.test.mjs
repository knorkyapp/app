// @vitest-environment node
// The text colours of every base and named scheme in src/styles/tokens.css
// keep WCAG AA contrast (4.5:1 for normal text) against the surfaces they are
// written on. Here, not under src/: it reads the stylesheet from disk, and the
// app's test run hands a CSS import over empty.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const tokens = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8')

/** The hex custom properties of each block, the root's merged under the rest. */
function palettes(css) {
  const blocks = {}
  for (const m of css.matchAll(/(:root|\[data-theme='([a-z-]+)'\])\s*\{([^}]*)\}/g)) {
    const name = m[2] ?? 'light'
    const vars = {}
    for (const v of m[3].matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)) vars[v[1]] = v[2]
    blocks[name] = vars
  }
  const root = blocks.light
  return Object.fromEntries(
    Object.entries(blocks).map(([name, vars]) => [name, { ...root, ...vars }]),
  )
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const all = palettes(tokens)
const AA = 4.5

describe('theme contrast', () => {
  it('finds the light base, the dark base and the named schemes', () => {
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['light', 'dark', 'nord', 'alabaster']))
    expect(Object.keys(all).length).toBeGreaterThan(10)
  })

  const cases = Object.entries(all).flatMap(([theme, p]) => [
    ...['text', 'text-muted', 'danger', 'success'].flatMap((fg) =>
      ['bg', 'surface'].map((bg) => [theme, fg, bg, p[fg], p[bg]]),
    ),
    ...['text', 'text-muted'].map((fg) => [theme, fg, 'surface-hover', p[fg], p['surface-hover']]),
    [theme, 'on-danger', 'danger', p['on-danger'], p.danger],
    [theme, 'on-success', 'success', p['on-success'], p.success],
  ])

  it.each(cases)('%s: --%s on --%s', (_theme, _fg, _bg, fg, bg) => {
    expect(fg).toMatch(/^#/)
    expect(bg).toMatch(/^#/)
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(AA)
  })
})
