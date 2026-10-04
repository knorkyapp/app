/** Why signing in, refreshing or signing out did not work. */
export type AuthErrorKind =
  | 'not-configured'
  /** The sign-in server refused (a bad grant, an unknown client, a wrong resource). */
  | 'provider'
  | 'state-mismatch'
  | 'timed-out'
  | 'storage'
  /** The sign-in server could not be reached, or answered `5xx`. */
  | 'network'
  | 'not-signed-in'

const PREFIX: Record<AuthErrorKind, string> = {
  'not-configured': 'sync is not configured: ',
  provider: 'the sign-in server refused: ',
  'state-mismatch': '',
  'timed-out': '',
  storage: 'the credential store failed: ',
  network: 'could not reach the sign-in server: ',
  'not-signed-in': '',
}

const FIXED: Partial<Record<AuthErrorKind, string>> = {
  'state-mismatch': 'the sign-in redirect did not match this attempt',
  'timed-out': 'the sign-in was not completed in time',
  'not-signed-in': 'not signed in',
}

export class AuthError extends Error {
  constructor(
    readonly kind: AuthErrorKind,
    detail = '',
  ) {
    super(FIXED[kind] ?? `${PREFIX[kind]}${detail}`)
    this.name = 'AuthError'
  }
}
