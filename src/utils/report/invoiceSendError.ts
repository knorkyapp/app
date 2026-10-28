import { InvoiceApiError } from '@/integrations/invoicing/types'
import { TAX_TYPES, type TaxType } from '@/domain/types'

type Translate = (key: string, named?: Record<string, unknown>) => string

/** A failed send, as the export dialog shows it. */
export interface SendError {
  /** The failure's kind, for tests and CSS to branch on rather than on copy. */
  kind: string
  /** The headline, already translated. */
  message: string
  /** Lexware's explanation, in the user's language where it is understood. */
  explained: string[]
  /** What Lexware said that is not understood here, in its own words. */
  unexplained: string[]
}

const ERROR_KEYS: Record<string, string> = {
  notConfigured: 'invoice.errors.notConfigured',
  unauthorized: 'invoice.errors.unauthorized',
  badRequest: 'invoice.errors.badRequest',
  notFound: 'invoice.errors.notFound',
  notAllowed: 'invoice.errors.notAllowed',
  rateLimited: 'invoice.errors.rateLimited',
  server: 'invoice.errors.server',
  network: 'invoice.errors.network',
}

/** `provider`: the tool's name, for the messages that name it. */
export function describeSendError(err: unknown, t: Translate, provider: string): SendError {
  const kind = err instanceof InvoiceApiError ? err.kind : 'unknown'
  const result: SendError = {
    kind,
    message: t(ERROR_KEYS[kind] ?? 'invoice.errors.unknown', { provider }),
    explained: [],
    unexplained: [],
  }
  for (const issue of err instanceof InvoiceApiError ? err.issues : []) {
    const text = explainIssue(issue, t, provider)
    if (text) result.explained.push(text)
    else result.unexplained.push(issue)
  }
  return result
}

/**
 * One of Lexware's "field: reason" lines, as a sentence in the user's
 * language, or null when it is not one this app knows. Lexware words these in
 * English whatever the account's language.
 */
export function explainIssue(issue: string, t: Translate, provider = ''): string | null {
  const taxType = /tax type '([^']+)' not allowed/i.exec(issue)?.[1]
  if (taxType) {
    const known = (TAX_TYPES as readonly string[]).includes(taxType)
    const label = known ? t(`invoice.taxTypes.${taxType as TaxType}`) : taxType
    return t('invoice.errors.issues.taxType', { type: label })
  }
  const missing = /^(.+): missing_entity$/.exec(issue)?.[1]
  if (missing) return t('invoice.errors.issues.missing', { field: missing, provider })
  return null
}
