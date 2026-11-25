// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { initials } from './initials'

describe('initials', () => {
  it('takes the first and last word of a name', () => {
    expect(initials('Ada King Lovelace')).toBe('AL')
    expect(initials('  ada  ')).toBe('A')
  })
  it('is empty for a blank name', () => {
    expect(initials('   ')).toBe('')
  })
  it('keeps a letter outside the basic plane whole', () => {
    expect(initials('𝒜da Öz')).toBe('𝒜Ö')
  })
})
