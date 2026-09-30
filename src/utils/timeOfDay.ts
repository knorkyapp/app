import type { HourCycle } from '@/utils/formatLocale'
import { isTwelveHour } from '@/utils/formatLocale'

export interface TimeOfDayOptions {
  /** Force 24 h or 12 h; leave undefined to let the locale choose. */
  hourCycle?: HourCycle
  locale: string
}

/** Hour and minute of an instant, in local time: "13:05" or "1:05 PM". */
export function formatTimeOfDay(iso: string, opts: TimeOfDayOptions): string {
  const twelve = isTwelveHour(opts.hourCycle, opts.locale)

  return new Intl.DateTimeFormat(opts.locale, {
    hour: twelve ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...(opts.hourCycle ? { hourCycle: opts.hourCycle } : {}),
  }).format(new Date(iso))
}
