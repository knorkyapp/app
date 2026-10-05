/**
 * What Lexware says is wrong with a refused request, as short "field: reason"
 * lines. It answers in one of two shapes:
 *
 * - `{"IssueList": [{"i18nKey": "missing_entity", "source": "shippingConditions"}]}`
 * - `{"message": "...", "details": [{"field": "lineItems[0].name", "message": "..."}]}`
 *
 * Only those fields are read, and each line is cut short: this is shown to the
 * user, and the rest of the body is not meant for them.
 */
export function readIssues(body: unknown): string[] {
  if (!body || typeof body !== 'object') return []
  const record = body as Record<string, unknown>
  const lines = [
    ...list(record.IssueList).map((i) => line(i.source, i.i18nKey ?? i.type)),
    ...list(record.details).map((d) => line(d.field, d.message ?? d.violation)),
  ].filter((l): l is string => l !== null)
  if (lines.length === 0 && typeof record.message === 'string') {
    lines.push(clip(record.message))
  }
  return lines.slice(0, MAX_LINES)
}

const MAX_LINES = 5
const MAX_LINE = 160

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
    : []
}

function line(where: unknown, what: unknown): string | null {
  const field = typeof where === 'string' ? where : ''
  const reason = typeof what === 'string' ? what : ''
  if (!field && !reason) return null
  return clip(field && reason ? `${field}: ${reason}` : field || reason)
}

const clip = (text: string): string =>
  text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text
