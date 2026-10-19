import { describe, it, expect } from 'vitest'
import { bumpError, tagError, versionsIn, withVersion } from './versions.mjs'

const texts = {
  packageJson:
    '{\n  "name": "x",\n  "private": true,\n  "version": "0.1.0",\n  "dependencies": { "a": "1.0.0" }\n}\n',
  cargoToml:
    '[package]\nname = "app"\nversion = "0.1.0"\nauthors = ["Someone"]\n\n[dependencies]\nserde = { version = "1.0" }\n',
  cargoLock:
    '[[package]]\nname = "anyhow"\nversion = "1.0.0"\n\n[[package]]\nname = "app"\nversion = "0.1.0"\ndependencies = [\n]\n',
  tauriConf: '{\n  "productName": "X",\n  "version": "0.1.0",\n  "identifier": "dev.x"\n}\n',
}

describe('release versions', () => {
  it('reads the version from all four files', () => {
    expect(versionsIn(texts)).toEqual({
      packageJson: '0.1.0',
      cargoToml: '0.1.0',
      cargoLock: '0.1.0',
      tauriConf: '0.1.0',
    })
  })

  it('writes the new version and touches nothing else', () => {
    const next = withVersion(texts, '0.2.0')
    expect(versionsIn(next)).toEqual({
      packageJson: '0.2.0',
      cargoToml: '0.2.0',
      cargoLock: '0.2.0',
      tauriConf: '0.2.0',
    })
    expect(next.cargoToml).toContain('serde = { version = "1.0" }')
    expect(next.cargoLock).toContain('name = "anyhow"\nversion = "1.0.0"')
    expect(next.packageJson).toContain('"a": "1.0.0"')
  })

  it('keeps Windows line endings', () => {
    const crlf = Object.fromEntries(
      Object.entries(texts).map(([k, v]) => [k, v.replace(/\n/g, '\r\n')]),
    )
    expect(versionsIn(withVersion(crlf, '0.2.0')).cargoLock).toBe('0.2.0')
  })

  it('refuses a version that is not plain semver, or not newer', () => {
    expect(bumpError('0.1.0', '0.2.0')).toBeNull()
    expect(bumpError('0.1.9', '0.1.10')).toBeNull()
    expect(bumpError('0.1.0', 'v0.2.0')).toMatch(/x\.y\.z/)
    expect(bumpError('0.1.0', '0.2')).toMatch(/x\.y\.z/)
    expect(bumpError('0.1.0', '0.1.0')).toMatch(/newer/)
    expect(bumpError('0.2.0', '0.1.9')).toMatch(/newer/)
  })

  it('checks that a tag names the version in every file', () => {
    expect(tagError('v0.1.0', versionsIn(texts))).toBeNull()
    expect(tagError('v0.2.0', versionsIn(texts))).toMatch(/0\.2\.0/)
    expect(tagError('0.1.0', versionsIn(texts))).toMatch(/v/)
    const mixed = { ...versionsIn(texts), tauriConf: '0.0.9' }
    expect(tagError('v0.1.0', mixed)).toMatch(/tauriConf/)
  })
})
