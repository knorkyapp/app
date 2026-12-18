// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { clearPlainTextCache, notePlainText, plainTextCacheSize, notePreview } from './preview'

describe('notePreview', () => {
  it('gives the first lines of the rendered text, without the markup', () => {
    const body =
      '# Plan\n\nWe **agreed** on the [budget](https://example.com).\n\n- one\n- two\n- three'
    expect(notePreview(body, 3)).toEqual(['Plan', 'We agreed on the budget.', 'one'])
  })

  it('is empty for an empty note', () => {
    expect(notePreview('')).toEqual([])
    expect(notePreview('\n\n  \n')).toEqual([])
  })

  it('keeps html as plain text: the source is never read as markup', () => {
    expect(notePreview('<b>bold</b> text')).toEqual(['<b>bold</b> text'])
  })

  it('reads only the start of a very long note', () => {
    const lines = notePreview('first\n\n' + 'x'.repeat(5_000_000))
    expect(lines[0]).toBe('first')
    expect(lines.join('').length).toBeLessThan(5000)
  })
})

describe('notePlainText', () => {
  const note = (body: string, bodyRev = 'r1') => ({ id: 'n1', bodyRev, body })

  it('reads the text without its markup, and again when the body changed', () => {
    expect(notePlainText(note('**bold** words'))).toContain('bold words')
    // the store shows a save before its revision is known: same revision, new body
    expect(notePlainText(note('other'))).toContain('other')
  })

  it('remembers by a small key, not by the whole body', () => {
    clearPlainTextCache()
    const a = notePlainText(note('x'.repeat(1000)))
    expect(notePlainText(note('x'.repeat(1000)))).toBe(a)
    expect(plainTextCacheSize()).toBe(1)
    expect(notePlainText(note('x'.repeat(1000), 'r2'))).toBe(a)
    expect(plainTextCacheSize()).toBe(2)
  })

  it('is forgotten on request (a wipe, a sign-out)', () => {
    notePlainText(note('text'))
    clearPlainTextCache()
    expect(plainTextCacheSize()).toBe(0)
  })
})
