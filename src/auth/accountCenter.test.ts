// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { accountCenterUrl } from './accountCenter'

describe('accountCenterUrl', () => {
  it("is the login server's own /account page", () => {
    expect(accountCenterUrl('http://localhost:3001/oidc')).toBe('http://localhost:3001/account')
    expect(accountCenterUrl('https://auth.example.com/oidc/')).toBe(
      'https://auth.example.com/account',
    )
  })

  it('is null when there is no usable login server', () => {
    expect(accountCenterUrl('')).toBeNull()
    expect(accountCenterUrl('not a url')).toBeNull()
    expect(accountCenterUrl('ftp://auth.example.com/oidc')).toBeNull()
  })
})
