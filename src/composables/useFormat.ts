import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { formatDuration } from '@/utils/duration'
import { formatMoney } from '@/utils/money'
import { formatTimeOfDay } from '@/utils/timeOfDay'
import { resolveHourCycle, resolveNumberLocale, isTwelveHour } from '@/utils/formatLocale'

/**
 * The formatters a template needs, bound to the settings store. Everything is
 * read through the store on each call, so a change on the settings page
 * re-renders every duration, amount and clock time at once.
 */
export function useFormat() {
  const settings = useSettingsStore()

  const numberLocale = computed(() => resolveNumberLocale(settings.numberFormat))
  const hourCycle = computed(() => resolveHourCycle(settings.timeFormat))
  const weekStart = computed(() => settings.weekStart)
  /** Does the clock read 12-hour (AM/PM) under the current setting + locale? */
  const twelveHour = computed(() => isTwelveHour(hourCycle.value, settings.locale))

  /** Totals and stored entry lengths. Running timers keep formatClock. */
  const duration = (
    ms: number,
    opts: { seconds?: boolean; dropZeroMinutes?: boolean } = {},
  ): string =>
    formatDuration(ms, {
      style: settings.durationFormat,
      seconds: opts.seconds,
      dropZeroMinutes: opts.dropZeroMinutes,
      locale: numberLocale.value,
    })

  const money = (cents: number, currency: string): string =>
    formatMoney(cents, currency, numberLocale.value)

  const time = (iso: string): string =>
    formatTimeOfDay(iso, { hourCycle: hourCycle.value, locale: settings.locale })

  /** "September 2026" for "2026-09"; the key itself when it is not one. */
  const month = (monthKey: string): string => {
    const [year, mon] = monthKey.split('-').map(Number)
    if (!year || !mon) return monthKey
    return new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(
      new Date(year, mon - 1, 1),
    )
  }

  return { duration, money, time, month, hourCycle, numberLocale, weekStart, twelveHour }
}
