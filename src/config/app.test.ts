// @vitest-environment node
import { describe, it, expect } from 'vitest'
import identity from './app-identity.json'
import { APP_NAME, APP_SLUG, buildEnvName, settingKey } from './app'

describe('app identity', () => {
  it('comes from app-identity.json', () => {
    expect(APP_NAME).toBe(identity.name)
    expect(APP_SLUG).toBe(identity.slug)
  })

  it('keeps the slug usable inside keys, event names and file names', () => {
    expect(APP_SLUG).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  it('prefixes settings keys with the slug', () => {
    expect(settingKey('theme')).toBe(`${identity.slug}.theme`)
    expect(settingKey('sync.mode')).toBe(`${identity.slug}.sync.mode`)
  })

  it('names build-time variables after the slug, upper-cased', () => {
    expect(buildEnvName('API_URL')).toBe(`VITE_${identity.slug.toUpperCase()}_API_URL`)
  })
})
