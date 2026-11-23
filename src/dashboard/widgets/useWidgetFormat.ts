import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import type { GroupDimension } from '@/domain/types'
import { NO_GROUP, UNTAGGED } from '@/utils/report/group'
import type { Measure } from '../catalog/props'

const HOUR_MS = 3_600_000

/** How a widget writes its numbers and its group names, in the app's formats. */
export function useWidgetFormat() {
  const { t, locale } = useI18n()
  const fmt = useFormat()

  const value = (measure: Measure, v: number, currency: string | null): string => {
    switch (measure) {
      case 'hours':
      case 'billableHours':
        return fmt.duration(v * HOUR_MS, { dropZeroMinutes: true })
      case 'amount':
        return currency ? fmt.money(Math.round(v * 100), currency) : '–'
      case 'entries':
        return String(v)
    }
  }

  // the engine names the gaps with sentinel keys; the words belong here
  const label = (dimension: GroupDimension, key: string, raw: string): string => {
    if (key === NO_GROUP) return t('report.none')
    if (key === UNTAGGED) return t('report.untagged')
    if (dimension === 'month' && /^\d{4}-\d{2}$/.test(key)) {
      const [y, m] = key.split('-').map(Number)
      return new Date(y, m - 1, 1).toLocaleDateString(locale.value, {
        month: 'short',
        year: '2-digit',
      })
    }
    if (dimension === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
      const [y, m, d] = key.split('-').map(Number)
      return new Date(y, m - 1, d).toLocaleDateString(locale.value, {
        day: 'numeric',
        month: 'short',
      })
    }
    return raw
  }

  return { value, label }
}
