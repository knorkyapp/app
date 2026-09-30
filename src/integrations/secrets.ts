import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/storage'
import { integrationsChanged } from './revision'

/** No OS credential store on this machine — we refuse to store rather than
 *  silently falling back to a plaintext file, which would look secure. */
export class SecretUnavailableError extends Error {
  constructor(cause: string) {
    super(cause)
    this.name = 'SecretUnavailableError'
  }
}

// Rust (src-tauri/src/commands.rs::map_keyring_err) prefixes only
// keyring::Error::NoStorageAccess — the variant that actually means "no
// credential store on this machine" — with this marker before it crosses the
// invoke boundary as a string. Every other keyring error (e.g. PlatformFailure,
// a locked keychain or a denied prompt) is a real failure and must surface as
// itself instead of being misclassified as "unavailable".
const UNAVAILABLE_MARKER = 'secret-store-unavailable: '

function wrap(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err)
  if (message.startsWith(UNAVAILABLE_MARKER)) {
    throw new SecretUnavailableError(message.slice(UNAVAILABLE_MARKER.length))
  }
  throw new Error(message)
}

export async function getSecret(account: string): Promise<string | null> {
  if (!isTauri()) return null
  try {
    return await invoke<string | null>('secret_get', { account })
  } catch (err) {
    return wrap(err)
  }
}

export async function setSecret(account: string, value: string): Promise<void> {
  if (!isTauri()) throw new SecretUnavailableError('not running on the desktop')
  try {
    await invoke('secret_set', { account, value })
  } catch (err) {
    wrap(err)
  }
  // only once it is actually stored: announcing a write that failed would send
  // the panel off to re-read a credential that is not there
  integrationsChanged()
}

export async function deleteSecret(account: string): Promise<void> {
  if (!isTauri()) return
  try {
    await invoke('secret_delete', { account })
  } catch (err) {
    wrap(err)
  }
  integrationsChanged()
}
