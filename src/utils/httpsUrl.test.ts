// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { isHttpsUrl } from './httpsUrl'

describe('isHttpsUrl', () => {
  it('takes an absolute https address', () => {
    expect(isHttpsUrl('https://github.com/acme/app/issues/1')).toBe(true)
    expect(isHttpsUrl('HTTPS://linear.app/acme/issue/ACM-1')).toBe(true)
  })

  it('refuses every other scheme, and anything that is no address', () => {
    for (const value of [
      'javascript:alert(1)',
      ' javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'http://example.com',
      'file:///etc/passwd',
      '//example.com',
      'example.com',
      '',
      null,
      undefined,
    ]) {
      expect(isHttpsUrl(value), String(value)).toBe(false)
    }
  })
})
