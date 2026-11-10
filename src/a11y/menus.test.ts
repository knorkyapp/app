// Every dropdown menu is non-modal. Reka's modal menu hides the rest of the
// page with aria-hidden while its controls stay focusable (axe:
// aria-hidden-focus); a menu is no dialog, so nothing needs hiding.
import { describe, it, expect } from 'vitest'

const sources = import.meta.glob('../**/*.vue', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('dropdown menus', () => {
  const roots = Object.entries(sources).flatMap(([file, text]) =>
    [...text.matchAll(/<DropdownMenuRoot\b[^>]*>/g)].map((m) => ({ file, tag: m[0] })),
  )

  it('are found', () => {
    expect(roots.length).toBeGreaterThan(0)
  })

  it.each(roots.map((r) => [r.file, r.tag]))('%s: %s is not modal', (_file, tag) => {
    expect(tag).toContain(':modal="false"')
  })
})
