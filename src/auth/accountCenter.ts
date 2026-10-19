/**
 * The login server's own profile page, where a user changes their password,
 * name and email. Logto serves it as its Account Center at `/account` on
 * the same host as the OIDC endpoint (`<host>/oidc`), once it is switched on
 * there — see "Sign-up and the profile page" in docs/logto-setup.md.
 *
 * Null when the login server address is not an http(s) URL, so the screen
 * shows no link rather than a broken one.
 */
export function accountCenterUrl(loginUrl: string): string | null {
  let url: URL
  try {
    url = new URL(loginUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return `${url.origin}/account`
}

/** Window name for the profile page, so a second click reuses its window. */
export const ACCOUNT_CENTER_WINDOW = 'account-center'
