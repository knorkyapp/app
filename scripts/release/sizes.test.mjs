import { describe, it, expect } from 'vitest'
import { LIMITS, LINUX_LIMITS, sizeWarnings } from './sizes.mjs'

const MB = 1024 * 1024

describe('release sizes', () => {
  it('says nothing while both files are within their limits', () => {
    expect(sizeWarnings({ installer: 9.6 * MB, app: 23.6 * MB })).toEqual([])
  })

  it('warns about the installer over 10 MB', () => {
    expect(sizeWarnings({ installer: 10.5 * MB, app: 23.6 * MB })).toEqual([
      'The installer is 10.5 MB, more than 10 MB.',
    ])
  })

  it('warns about the app over 30 MB', () => {
    expect(sizeWarnings({ installer: 9 * MB, app: 31.2 * MB })).toEqual([
      'The app is 31.2 MB, more than 30 MB.',
    ])
  })

  it('allows a bigger installer on Linux, and only there', () => {
    const sizes = { installer: 100 * MB, app: 23.6 * MB }
    expect(sizeWarnings(sizes, LINUX_LIMITS)).toEqual([])
    expect(sizeWarnings(sizes)).toEqual(['The installer is 100 MB, more than 10 MB.'])
  })

  it('warns when a file was not found, so a moved file does not pass unchecked', () => {
    expect(sizeWarnings({ installer: null, app: 23.6 * MB })).toEqual([
      'The installer was not found, so its size was not checked.',
    ])
  })

  it('the limits are 10 MB for the installer and 30 MB for the app', () => {
    expect(LIMITS).toEqual({ installer: 10 * MB, app: 30 * MB })
  })
})
