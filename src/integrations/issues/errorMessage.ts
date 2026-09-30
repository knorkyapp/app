import type { IssueApiError } from './types'

/**
 * The i18n key and parameters for one provider failure. Shared by the Issues
 * panel and the settings repository picker: the same rejected token reaches the
 * user through both, and it should not be described two different ways.
 *
 * Returns the key rather than the text so the caller supplies its own `t` —
 * this stays a plain function, usable outside a component.
 */
export function issueErrorMessage(
  error: IssueApiError,
  name: string,
): { key: string; params: Record<string, unknown> } {
  if (error.kind === 'auth') return { key: 'issues.errorAuth', params: { name } }
  if (error.kind === 'rateLimit') {
    // retryAfter is null whenever the header was absent or unparseable —
    // inventing a number there would be a lie the app has no basis for, so the
    // message without one is the honest fallback.
    return error.retryAfter === null
      ? { key: 'issues.errorRateLimitUnknown', params: { name } }
      : { key: 'issues.errorRateLimit', params: { name, seconds: error.retryAfter } }
  }
  if (error.kind === 'network') return { key: 'issues.errorNetwork', params: { name } }
  return { key: 'issues.errorApi', params: { name, message: error.message } }
}
