/**
 * Format integer cents as a currency string in the given locale, e.g.
 * 123456 + "EUR" + "de-DE" -> "1.234,56 €". No locale = the system's.
 */
export function formatMoney(cents: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100)
  } catch {
    // unknown currency code -> fall back to a plain amount with the code
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}
