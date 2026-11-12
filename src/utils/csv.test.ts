// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { toCsv } from './csv'

describe('toCsv', () => {
  it('joins cells with commas and rows with CRLF', () => {
    expect(
      toCsv([
        ['a', 'b'],
        ['1', '2'],
      ]),
    ).toBe('a,b\r\n1,2')
  })

  it('quotes fields containing a comma', () => {
    expect(toCsv([['3,83', 'x']])).toBe('"3,83",x')
  })

  it('escapes embedded double quotes by doubling them', () => {
    expect(toCsv([['say "hi"']])).toBe('"say ""hi"""')
  })

  it('quotes fields with newlines', () => {
    expect(toCsv([['line\nbreak']])).toBe('"line\nbreak"')
  })

  it('leaves plain fields unquoted', () => {
    expect(toCsv([['Build login', '2h 0m']])).toBe('Build login,2h 0m')
  })
})
