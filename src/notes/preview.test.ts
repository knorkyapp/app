// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { notePreview } from './preview'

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
