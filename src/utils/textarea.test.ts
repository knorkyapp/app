// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { firstLine, isCommitEnter } from './textarea'

const key = (over: Partial<KeyboardEvent>) =>
  ({ key: 'Enter', shiftKey: false, isComposing: false, ...over }) as KeyboardEvent

describe('isCommitEnter', () => {
  it('is plain Enter only — Shift+Enter breaks the line, a composing Enter is neither', () => {
    expect(isCommitEnter(key({}))).toBe(true)
    expect(isCommitEnter(key({ shiftKey: true }))).toBe(false)
    expect(isCommitEnter(key({ isComposing: true }))).toBe(false)
    expect(isCommitEnter(key({ key: 'a' }))).toBe(false)
  })
})

describe('firstLine', () => {
  it('is the text up to the first line break, or all of it', () => {
    expect(firstLine('Build\nv2\nlater')).toBe('Build')
    expect(firstLine('Build')).toBe('Build')
  })
})
