import { NOTE_PASSWORD_MIN } from '@/domain/notes'

/** What the cipher hashes: the password after NFC. */
export const normalisePassword = (password: string): string => password.normalize('NFC')

/** Whether a new password is long enough: characters (code points) after NFC, not UTF-16 units. */
export function passwordLongEnough(password: string): boolean {
  return [...normalisePassword(password)].length >= NOTE_PASSWORD_MIN
}

/** Whether the two entries are the same password. */
export function passwordsMatch(password: string, repeat: string): boolean {
  return normalisePassword(password) === normalisePassword(repeat)
}
