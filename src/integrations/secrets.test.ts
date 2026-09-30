import { describe, it, expect, vi, afterEach } from 'vitest'
import { deleteSecret, getSecret, setSecret, SecretUnavailableError } from './secrets'
import { integrationsRevision } from './revision'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))

describe('secrets', () => {
  // reset happens in afterEach, not beforeEach: resetting a vi.mock'd invoke
  // right before a test that rejects on its first tick races vitest's
  // per-test unhandled-rejection tracking here and misattributes the
  // rejection, failing the test even though the implementation is correct
  afterEach(() => {
    invoke.mockReset()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('returns null off the desktop instead of calling Tauri', async () => {
    expect(await getSecret('linear')).toBeNull()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('reads a stored secret on the desktop', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    invoke.mockResolvedValue('lin_api_x')
    expect(await getSecret('linear')).toBe('lin_api_x')
    expect(invoke).toHaveBeenCalledWith('secret_get', { account: 'linear' })
  })

  it('translates a missing credential store into SecretUnavailableError', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    // marker format produced by map_keyring_err() for keyring::Error::NoStorageAccess
    // (see src-tauri/src/commands.rs)
    invoke.mockRejectedValue(
      "secret-store-unavailable: Couldn't access platform secure storage: no keyring found",
    )
    const err = await setSecret('linear', 'x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SecretUnavailableError)
  })

  // The Issues panel is mounted beside the settings page that writes here, so it
  // cannot learn about a new token by mounting again — it watches this instead.
  describe('announcing a change', () => {
    function desktop() {
      ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    }

    it('announces a stored credential', async () => {
      desktop()
      invoke.mockResolvedValue(undefined)
      const before = integrationsRevision.value
      await setSecret('github', 'ghp_x')
      expect(integrationsRevision.value).toBeGreaterThan(before)
    })

    it('announces a removed credential', async () => {
      desktop()
      invoke.mockResolvedValue(undefined)
      const before = integrationsRevision.value
      await deleteSecret('github')
      expect(integrationsRevision.value).toBeGreaterThan(before)
    })

    // sending the panel off to re-read a credential that was never written
    // would make it flicker through a state that never existed
    it('says nothing when the write failed', async () => {
      desktop()
      invoke.mockRejectedValue('Platform secure storage failure: keychain is locked')
      const before = integrationsRevision.value
      await setSecret('github', 'ghp_x').catch(() => {})
      expect(integrationsRevision.value).toBe(before)
    })

    it('says nothing merely for reading one', async () => {
      desktop()
      invoke.mockResolvedValue('ghp_x')
      const before = integrationsRevision.value
      await getSecret('github')
      expect(integrationsRevision.value).toBe(before)
    })
  })

  it('surfaces a genuine platform failure instead of misclassifying it as unavailable', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    // keyring::Error::PlatformFailure's Display text — a locked keychain, a denied
    // prompt, etc. — is a real failure and must NOT collapse into SecretUnavailableError
    invoke.mockRejectedValue('Platform secure storage failure: keychain is locked')
    const err = await setSecret('linear', 'x').catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(SecretUnavailableError)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe('Platform secure storage failure: keychain is locked')
  })
})
