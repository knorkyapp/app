// @vitest-environment node
import { describe, expect, it } from 'vitest'

// The mark of a coding agent at work is 8px small: in every theme it keeps 3:1
// (WCAG's floor for graphics) against each colour a task card can have.

// read from disk: Vitest hands an imported stylesheet over empty
const { readFileSync } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:fs'): { readFileSync(p: string, e: 'utf8'): string } }
  }
).process.getBuiltinModule('node:fs')
const css = readFileSync('src/styles/tokens.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
type Vars = Record<string, string>
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  selector,
  vars: Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1], m[2]]),
  ) as Vars,
}))
const root: Vars = Object.assign(
  {},
  ...rules.filter((r) => r.selector.includes(':root')).map((r) => r.vars),
)
const themes = rules.flatMap((r): [string, Vars][] => {
  const name = /\[data-theme='([\w-]+)'\]/.exec(r.selector)?.[1]
  return name && r.vars.surface ? [[name, { ...root, ...r.vars }]] : []
})

type Rgb = number[]
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const mix = (a: Rgb, b: Rgb, share: number): Rgb => a.map((v, i) => v * share + b[i] * (1 - share))
function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

describe('--agent-working', () => {
  const token = /--agent-working: color-mix\(in srgb, (#\w{6}) (\d+)%, var\(--text\)\)/.exec(css)!

  it('finds the themes', () => expect(themes.length).toBeGreaterThan(8))

  it.each([['light', root] as [string, Vars], ...themes])('stands out in %s', (_, v) => {
    const mark = mix(rgb(token[1]), rgb(v.text), Number(token[2]) / 100)
    const surface = rgb(v.surface)
    const running = mix(rgb(v.primary), surface, 0.08) // TaskCard's running tint
    for (const under of [surface, rgb(v['surface-hover']), rgb(v.bg), running]) {
      expect(contrast(mark, under)).toBeGreaterThanOrEqual(3)
    }
  })
})
