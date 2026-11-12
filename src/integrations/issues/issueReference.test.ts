// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { findIssueReference, parseIssueInput, stripIssueReference } from './issueReference'

describe('findIssueReference', () => {
  it('reads a Linear identifier off the title', () => {
    expect(findIssueReference('Fix login #ENG-555')).toEqual({ source: 'linear', text: 'ENG-555' })
  })

  it('reads a bare number as a GitHub issue', () => {
    expect(findIssueReference('Fix login #2343')).toEqual({ source: 'github', text: '2343' })
  })

  it('finds the reference anywhere in the title', () => {
    expect(findIssueReference('#ENG-1 rename the export')?.text).toBe('ENG-1')
    expect(findIssueReference('Ship app#42 today')?.text).toBe('42')
  })

  it('does not mistake the number half of a Linear identifier for a GitHub issue', () => {
    expect(findIssueReference('#ENG-214')).toEqual({ source: 'linear', text: 'ENG-214' })
  })

  it('ignores text with no reference in it', () => {
    expect(findIssueReference('Fix login')).toBeNull()
    expect(findIssueReference('ENG-555 without a hash')).toBeNull()
    expect(findIssueReference('#')).toBeNull()
    // a colour, not an issue
    expect(findIssueReference('Use #00ff00 for the accent')).toBeNull()
  })

  it('does not read a number glued to letters as a reference', () => {
    expect(findIssueReference('#2343x')).toBeNull()
  })

  it('takes the first reference when a title carries several', () => {
    // one task links to one issue, so a second reference has nowhere to go
    expect(findIssueReference('#ENG-5 and #ENG-6')?.text).toBe('ENG-5')
  })
})

describe('stripIssueReference', () => {
  it('removes a trailing reference and the space before it', () => {
    expect(stripIssueReference('Fix login #ENG-555')).toBe('Fix login')
  })

  it('removes a leading reference', () => {
    expect(stripIssueReference('#2343 Bump the parser')).toBe('Bump the parser')
  })

  it('closes the gap a reference in the middle leaves behind', () => {
    expect(stripIssueReference('Fix #ENG-555 login')).toBe('Fix login')
  })

  it('takes the brackets the reference was written inside with it', () => {
    expect(stripIssueReference('Bump the parser (#2343)')).toBe('Bump the parser')
    expect(stripIssueReference('[#ENG-555] Fix login')).toBe('Fix login')
    // an unmatched bracket is part of the title, not packaging around the reference
    expect(stripIssueReference('Fix login (#ENG-555')).toBe('Fix login (')
  })

  it('leaves a title with no reference untouched', () => {
    expect(stripIssueReference('Fix login')).toBe('Fix login')
  })

  // a task has to keep a name
  it('leaves a title that is nothing but its reference alone', () => {
    expect(stripIssueReference('#ENG-555')).toBe('#ENG-555')
    expect(stripIssueReference('(#2343)')).toBe('(#2343)')
  })

  it('removes only the first reference, since only that one was connected', () => {
    expect(stripIssueReference('#ENG-5 and #ENG-6')).toBe('and #ENG-6')
  })
})

describe('parseIssueInput', () => {
  it('reads a Linear ID, with or without the hash, in any case', () => {
    expect(parseIssueInput('ENG-555')).toEqual({ source: 'linear', text: 'ENG-555' })
    expect(parseIssueInput(' #eng-555 ')).toEqual({ source: 'linear', text: 'ENG-555' })
  })

  it('reads a number as a GitHub issue', () => {
    expect(parseIssueInput('2343')).toEqual({ source: 'github', text: '2343' })
    expect(parseIssueInput('#2343')).toEqual({ source: 'github', text: '2343' })
  })

  it('reads the issue out of a pasted link', () => {
    expect(parseIssueInput('https://linear.app/acme/issue/ENG-555/fix-login')).toEqual({
      source: 'linear',
      text: 'ENG-555',
    })
    expect(parseIssueInput('https://github.com/acme/web/issues/42')).toEqual({
      source: 'github',
      text: '42',
      repo: 'acme/web',
    })
    expect(parseIssueInput('https://github.com/acme/web/pull/7')?.text).toBe('7')
  })

  // the whole input is the reference: anything around it is a typo, not an issue
  it('rejects text that is not only a reference', () => {
    expect(parseIssueInput('fix 12')).toBeNull()
    expect(parseIssueInput('ENG-555 login')).toBeNull()
    expect(parseIssueInput('')).toBeNull()
  })
})
