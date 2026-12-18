// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { withDevProfile } from './tauri.mjs'

const app = { identifier: 'dev.example.acme', slug: 'acme' }
const configOf = (args) => JSON.parse(args[args.indexOf('--config') + 1])

describe('withDevProfile', () => {
  it('runs dev under the dev profile: its own folder and its own sign-in', () => {
    const run = withDevProfile(['dev'], {}, app)
    expect(configOf(run.args)).toEqual({ identifier: 'dev.example.acme.dev' })
    expect(run.env.ACME_PROFILE).toBe('dev')
  })

  it('keeps a profile already chosen, for folder and sign-in alike', () => {
    const run = withDevProfile(['dev'], { ACME_PROFILE: 'synctest' }, app)
    expect(configOf(run.args)).toEqual({ identifier: 'dev.example.acme.synctest' })
    expect(run.env.ACME_PROFILE).toBe('synctest')
  })

  it('treats a blank profile as none chosen', () => {
    const run = withDevProfile(['dev'], { ACME_PROFILE: '  ' }, app)
    expect(run.env.ACME_PROFILE).toBe('dev')
  })

  it('puts its config first, so one on the command line wins', () => {
    const run = withDevProfile(['dev', '--config', 'other.json'], {}, app)
    expect(run.args.slice(0, 2)).toEqual(['dev', '--config'])
    expect(run.args.slice(3)).toEqual(['--config', 'other.json'])
  })

  it('leaves every other command alone', () => {
    const env = { PATH: 'x' }
    const args = ['build', '--bundles', 'nsis']
    expect(withDevProfile(args, env, app)).toEqual({ args, env })
  })
})
