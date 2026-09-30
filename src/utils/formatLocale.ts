// The four display-format preferences and how each resolves to something Intl
// understands. Kept free of Vue so the settings store, the pure formatters and
// the tests can all import it.

export type TimeFormat = 'auto' | '24h' | '12h'
export type DurationFormat = 'hm' | 'clock' | 'decimal'
/**
 * Not regions — examples. These four tags are the four distinct ways Intl
 * writes 1234.56: "1,234.56", "1.234,56", "1'234.56", "1 234,56".
 */
export type NumberFormat = 'auto' | 'en-US' | 'de-DE' | 'de-CH' | 'fr-FR'
export type WeekStart = 'monday' | 'sunday'

export const TIME_FORMATS: readonly TimeFormat[] = ['auto', '24h', '12h']
export const DURATION_FORMATS: readonly DurationFormat[] = ['hm', 'clock', 'decimal']
export const NUMBER_FORMATS: readonly NumberFormat[] = ['auto', 'en-US', 'de-DE', 'de-CH', 'fr-FR']
export const WEEK_STARTS: readonly WeekStart[] = ['monday', 'sunday']

const oneOf =
  <T extends string>(list: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (list as readonly string[]).includes(v)

export const isTimeFormat = oneOf(TIME_FORMATS)
export const isDurationFormat = oneOf(DURATION_FORMATS)
export const isNumberFormat = oneOf(NUMBER_FORMATS)
export const isWeekStart = oneOf(WEEK_STARTS)

export type HourCycle = 'h23' | 'h12'

/** `undefined` means "let the locale decide", which is what 'auto' asks for. */
export function resolveHourCycle(setting: TimeFormat): HourCycle | undefined {
  if (setting === '24h') return 'h23'
  if (setting === '12h') return 'h12'
  return undefined
}

const FALLBACK_NUMBER_LOCALE = 'en-US'

/**
 * 'auto' follows the system language, not the app language: money already
 * formatted that way, and a German OS with the English UI still wants
 * "1.234,56 €".
 */
export function resolveNumberLocale(setting: NumberFormat): string {
  if (setting !== 'auto') return setting
  const lang = typeof navigator !== 'undefined' ? navigator?.language : undefined
  return lang || FALLBACK_NUMBER_LOCALE
}

/**
 * Does this hour-cycle/locale combination read as 12-hour (AM/PM)? The one
 * seam every "does the clock show AM/PM" question routes through, so 'auto'
 * resolves to the same answer everywhere it is asked — the calendar's own
 * "24h vs 12h" toggle, and the Intl probe `formatTimeOfDay` used inline.
 */
export function isTwelveHour(hourCycle: HourCycle | undefined, locale: string): boolean {
  if (hourCycle === 'h12') return true
  if (hourCycle === 'h23') return false
  return new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 === true
}
