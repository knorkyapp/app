import type { TimeEntry } from '@/domain/types'
import { computeEarnedCents } from '@/utils/clientStats'
import type { MetaIndex } from './meta'
import { effectiveCurrency, effectiveRateCents } from './rate'
import type { Amount, ReportTotals } from './types'

/**
 * Sum a set of entries.
 *
 * Money is billed per (task, currency) rather than per entry: computeEarnedCents
 * rounds time to 1/100 h before multiplying, and rounding each slice separately
 * drifts away from the hours actually shown.
 *
 * buildReport calls this once per group AND once more for the report's own
 * totals row. When a single task's entries are split across more than one
 * group — grouping by day with the same task worked on several different
 * days is the common case — each group rounds that task's slice of time
 * independently, and those per-group roundings do not necessarily sum to the
 * one rounding the totals row computes over the task's *combined* duration.
 * The Amount column can therefore legitimately fail to add up.
 *
 * Worked example, at EUR 100/h: a task worked 18m20s (1,100,000 ms) on each
 * of three different days.
 *   Per-day row:  1,100,000 ms = 0.30555…h -> rounds to 0.31h -> EUR 31.00
 *                 three rows -> EUR 93.00
 *   Totals row:   3,300,000 ms = 0.91666…h -> rounds to 0.92h -> EUR 92.00
 * EUR 93.00 != EUR 92.00, by design: it is inherent to "round to the displayed
 * hours, once per row". Rounding per entry instead would silently disagree with
 * the hours displayed on screen, which is the rule this function exists to
 * uphold. The UI carries a notice for
 * this (see `showTaskSpanNotice` in report/index.vue, alongside the
 * tag-fan-out notice, which is the same phenomenon from a different cause).
 */
export function accumulate(entries: TimeEntry[], index: MetaIndex): ReportTotals {
  let ms = 0
  let billableMs = 0
  let entryCount = 0
  // (currency, rate, task) -> ms, so each task bills once at its own rate
  const billable = new Map<string, { currency: string; rate: number; ms: number }>()

  for (const entry of entries) {
    const meta = index.of(entry.taskId)
    if (!meta) continue
    ms += entry.durationMs
    entryCount += 1
    if (!meta.billable) continue
    billableMs += entry.durationMs

    const currency = effectiveCurrency(meta)
    const rate = effectiveRateCents(meta)
    const key = `${currency}|${rate}|${meta.task.id}`
    const bucket = billable.get(key)
    if (bucket) bucket.ms += entry.durationMs
    else billable.set(key, { currency, rate, ms: entry.durationMs })
  }

  const byCurrency = new Map<string, number>()
  for (const { currency, rate, ms: taskMs } of billable.values())
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + computeEarnedCents(taskMs, rate))

  const amounts: Amount[] = [...byCurrency.entries()]
    .map(([currency, cents]) => ({ currency, cents }))
    .sort((a, b) => a.currency.localeCompare(b.currency))

  return { ms, billableMs, amounts, entryCount }
}
