import { describe, it, expect } from 'vitest'
import { CLI, DEFAULT_HOST, leftovers, uploadPlan } from './sourcemaps.mjs'

const release = { name: 'app', version: '0.3.0' }
const env = { POSTHOG_CLI_API_KEY: 'phx_key', POSTHOG_CLI_PROJECT_ID: '42' }

describe('source map upload plan', () => {
  it('uploads nothing without a key', () => {
    expect(uploadPlan({}, release)).toBeNull()
    expect(uploadPlan({ POSTHOG_CLI_API_KEY: '  ', POSTHOG_CLI_PROJECT_ID: '42' }, release)).toBe(
      null,
    )
  })

  it('refuses a key without a project, rather than uploading nowhere', () => {
    expect(() => uploadPlan({ POSTHOG_CLI_API_KEY: 'phx_key' }, release)).toThrow(
      'POSTHOG_CLI_PROJECT_ID',
    )
  })

  it('marks the files first, then uploads the maps and deletes them', () => {
    const [inject, upload] = uploadPlan(env, release).steps
    expect(inject).toContain('inject')
    expect(upload).toContain('upload')
    expect(upload).toContain('--delete-after')
    expect(inject).not.toContain('--delete-after')
    for (const step of [inject, upload]) {
      expect(step.slice(0, 3)).toEqual(['dlx', '--allow-build=@posthog/cli', CLI])
      expect(step).toEqual(expect.arrayContaining(['--directory', 'dist']))
    }
  })

  it('names the release and version, and the commit when the build knows it', () => {
    const [, upload] = uploadPlan(
      { ...env, RAILWAY_GIT_COMMIT_SHA: 'abcdef1234567890' },
      release,
    ).steps
    const after = (flag) => upload[upload.indexOf(flag) + 1]
    expect(after('--release-name')).toBe('app')
    expect(after('--release-version')).toBe('0.3.0')
    expect(after('--build')).toBe('abcdef123456')
    expect(uploadPlan(env, release).steps[1]).not.toContain('--build')
  })

  it('sends to the EU cloud unless told otherwise', () => {
    const host = (e) => {
      const step = uploadPlan(e, release).steps[0]
      return step[step.indexOf('--host') + 1]
    }
    expect(host(env)).toBe(DEFAULT_HOST)
    expect(host({ ...env, POSTHOG_CLI_HOST: 'https://us.posthog.com' })).toBe(
      'https://us.posthog.com',
    )
  })

  it('never puts the key on the command line', () => {
    expect(uploadPlan(env, release).steps.flat().join(' ')).not.toContain('phx_key')
  })
})

describe('source map leftovers', () => {
  it('finds maps, and code that still names one', () => {
    expect(
      leftovers([
        { path: 'dist/assets/index-a.js', text: 'x()\n' },
        { path: 'dist/assets/index-a.js.map' },
        { path: 'dist/assets/share-b.js', text: 'y()\n//# sourceMappingURL=share-b.js.map' },
        { path: 'dist/fonts/f.woff2' },
      ]),
    ).toEqual(['dist/assets/index-a.js.map', 'dist/assets/share-b.js'])
  })

  it('lets the chunk id PostHog adds pass', () => {
    expect(leftovers([{ path: 'dist/a.js', text: 'x()\n//# chunkId=0198abcd' }])).toEqual([])
  })
})
