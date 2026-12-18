import { NONCE_BYTES, SALT_BYTES, parseEnvelope, serialiseEnvelope } from '../crypto/envelope'
import { UnreadableNote, WrongNotePassword, type NoteKey } from '../crypto/noteCipher'

/**
 * Stands in for the slow cipher in tests: a real envelope, whose data is the
 * password and the text in plain base64.
 */
export const control: {
  /** While set, every call waits for it. */
  gate: Promise<void> | null
  encryptFails: boolean
} = { gate: null, encryptFails: false }

/** Holds the cipher back; the returned function lets it go on. */
export function holdCipher(): () => void {
  let release = () => {}
  control.gate = new Promise((resolve) => {
    release = () => {
      control.gate = null
      resolve()
    }
  })
  return () => release()
}

let nonces = 0

const KDF: NoteKey['kdf'] = {
  name: 'argon2id',
  memoryKiB: 8192,
  passes: 1,
  lanes: 1,
  salt: btoa('s'.repeat(SALT_BYTES)),
}

const keyOf = (password: string): NoteKey => ({
  key: { password } as unknown as CryptoKey,
  kdf: KDF,
})

export function seal(password: string, text: string): string {
  const nonce = btoa(String(++nonces).padStart(NONCE_BYTES, '0'))
  const data = btoa(encodeURIComponent(JSON.stringify({ password, text })))
  return serialiseEnvelope({ v: 1, kdf: KDF, cipher: 'aes-256-gcm', nonce, data })
}

export function unseal(body: string): { password: string; text: string } {
  const envelope = parseEnvelope(body)
  if (!envelope) throw new UnreadableNote()
  return JSON.parse(decodeURIComponent(atob(envelope.data)))
}

export async function createNoteKey(password: string): Promise<NoteKey> {
  await control.gate
  return keyOf(password)
}

export async function encryptNote(key: NoteKey, text: string): Promise<string> {
  await control.gate
  if (control.encryptFails) throw new Error('no cipher')
  return seal((key.key as unknown as { password: string }).password, text)
}

export async function openNote(
  password: string,
  body: string,
): Promise<{ key: NoteKey; text: string }> {
  await control.gate
  const held = unseal(body)
  if (held.password !== password) throw new WrongNotePassword()
  return { key: keyOf(password), text: held.text }
}
