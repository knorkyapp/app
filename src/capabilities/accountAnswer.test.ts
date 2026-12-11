import { describe, expect, it } from 'vitest'
import { parseAccountAnswer } from './accountAnswer'

const FREE = {
  version: 1,
  label: 'Free',
  limits: { workspaces: 1, clients: 1, projects: 1, tasks: null },
  features: [],
}

describe('parseAccountAnswer', () => {
  it('reads the documented answer', () => {
    expect(
      parseAccountAnswer({
        capabilities: FREE,
        upgradeUrl: 'https://knorky.com/konto/',
        manageUrl: 'https://knorky.com/konto/',
        canDeleteAccount: true,
      }),
    ).toEqual({
      capabilities: { ...FREE, label: 'Free' },
      upgradeUrl: 'https://knorky.com/konto/',
      manageUrl: 'https://knorky.com/konto/',
      canDeleteAccount: true,
    })
  })

  it('leaves out links the server did not send, and links that are not http(s)', () => {
    const answer = parseAccountAnswer({ capabilities: FREE, upgradeUrl: 'javascript:alert(1)' })
    expect(answer?.upgradeUrl).toBeNull()
    expect(answer?.manageUrl).toBeNull()
  })

  it('says the account cannot be deleted unless the server says it can', () => {
    expect(parseAccountAnswer({ capabilities: FREE })?.canDeleteAccount).toBe(false)
    expect(
      parseAccountAnswer({ capabilities: FREE, canDeleteAccount: 'yes' })?.canDeleteAccount,
    ).toBe(false)
  })

  it('treats a blank or missing label as none', () => {
    expect(
      parseAccountAnswer({ capabilities: { ...FREE, label: ' ' } })?.capabilities.label,
    ).toBeNull()
    const unlabelled: Record<string, unknown> = { ...FREE }
    delete unlabelled.label
    expect(parseAccountAnswer({ capabilities: unlabelled })?.capabilities.label).toBeNull()
  })

  it('refuses what it cannot read, so an unknown format never limits anyone', () => {
    expect(parseAccountAnswer(null)).toBeNull()
    expect(parseAccountAnswer({ capabilities: { ...FREE, version: 2 } })).toBeNull()
    expect(parseAccountAnswer({ capabilities: { ...FREE, limits: { workspaces: 1 } } })).toBeNull()
    expect(
      parseAccountAnswer({ capabilities: { ...FREE, limits: { ...FREE.limits, clients: -1 } } }),
    ).toBeNull()
    expect(
      parseAccountAnswer({ capabilities: { ...FREE, limits: { ...FREE.limits, clients: 1.5 } } }),
    ).toBeNull()
    expect(parseAccountAnswer({ capabilities: { ...FREE, features: 'api' } })).toBeNull()
  })
})
