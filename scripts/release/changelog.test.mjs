import { describe, it, expect } from 'vitest'
import { notesFor, unreleased, withRelease } from './changelog.mjs'

const text = `# Changelog

Intro text.

## Unreleased

- Updates are offered first and download on click.
- A setting downloads them automatically.

## 0.1.2 — 2026-10-19

- Test release.

## 0.1.1 — 2026-10-19

- First release.
`

describe('changelog', () => {
  it('reads what is not released yet', () => {
    expect(unreleased(text)).toBe(
      '- Updates are offered first and download on click.\n- A setting downloads them automatically.',
    )
  })

  it('finds nothing unreleased in an empty section or without one', () => {
    expect(unreleased('# Changelog\n\n## Unreleased\n\n## 0.1.2 — 2026-10-19\n\n- x\n')).toBe('')
    expect(unreleased('# Changelog\n')).toBe('')
  })

  it('turns the unreleased notes into the version, leaving an empty section on top', () => {
    const next = withRelease(text, '0.1.3', '2026-10-20')
    expect(unreleased(next)).toBe('')
    expect(notesFor(next, '0.1.3')).toBe(unreleased(text))
    expect(notesFor(next, '0.1.2')).toBe('- Test release.')
    expect(next.indexOf('## Unreleased')).toBeLessThan(next.indexOf('## 0.1.3 — 2026-10-20'))
  })

  it('reads one version’s notes, the last one too', () => {
    expect(notesFor(text, '0.1.1')).toBe('- First release.')
    expect(notesFor(text, '9.9.9')).toBe('')
  })

  it('keeps Windows line endings', () => {
    const crlf = text.replace(/\n/g, '\r\n')
    const next = withRelease(crlf, '0.1.3', '2026-10-20')
    expect(notesFor(next, '0.1.3')).toBe(unreleased(crlf))
    expect(next).not.toMatch(/[^\r]\n/)
  })
})
