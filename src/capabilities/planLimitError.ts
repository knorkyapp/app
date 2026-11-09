import type { LimitedKind } from './planRules'

/**
 * Thrown when the account's plan stops a change before it is made. The
 * upgrade window has already opened by then, so this is expected: no crash
 * report, and no error text on top of the window.
 */
export class PlanLimitError extends Error {
  readonly reason: LimitedKind | 'read-only'

  constructor(reason: LimitedKind | 'read-only') {
    super(`the account's plan does not allow this (${reason})`)
    this.name = 'PlanLimitError'
    this.reason = reason
  }
}

export function isPlanLimitError(error: unknown): error is PlanLimitError {
  return error instanceof PlanLimitError
}
