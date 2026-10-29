import { computeEarnedCents } from '@/utils/clientStats'
import type { Range } from '@/utils/workGoal'

/** Time worked, credited as the reports count it, that started at `startMs`. */
export interface WorkedSpan {
  taskId: string
  startMs: number
  ms: number
}

/** Where a task's time goes: its project, and what an hour of it earns in which currency. */
export interface SpanOwner {
  projectId: string
  rateCents: number
  currency: string | null
}

export interface ProjectShare {
  projectId: string
  ms: number
}

export interface Earned {
  currency: string
  cents: number
}

/** What the week, day or month on screen adds up to. */
export interface RangeSummary {
  ms: number
  /** Longest first. */
  projects: ProjectShare[]
  /** One per currency, largest first; none when nothing had a rate. */
  earned: Earned[]
}

/**
 * Add up the spans that started in `range`: the time, each project's share of
 * it, and the money per currency. Money is billed once per rate from the
 * summed time, as the dashboard does, so rounding does not drift.
 */
export function summarizeRange(
  spans: WorkedSpan[],
  range: Range,
  ownerOf: (taskId: string) => SpanOwner | undefined,
): RangeSummary {
  let ms = 0
  const byProject = new Map<string, number>()
  const byRate = new Map<string, { currency: string; rateCents: number; ms: number }>()
  for (const s of spans) {
    if (s.startMs < range.fromMs || s.startMs >= range.toMs || s.ms <= 0) continue
    ms += s.ms
    const owner = ownerOf(s.taskId)
    if (!owner) continue
    byProject.set(owner.projectId, (byProject.get(owner.projectId) ?? 0) + s.ms)
    if (owner.rateCents > 0 && owner.currency) {
      const key = `${owner.currency}:${owner.rateCents}`
      const slot = byRate.get(key) ?? {
        currency: owner.currency,
        rateCents: owner.rateCents,
        ms: 0,
      }
      slot.ms += s.ms
      byRate.set(key, slot)
    }
  }
  const earnedBy = new Map<string, number>()
  for (const r of byRate.values()) {
    earnedBy.set(
      r.currency,
      (earnedBy.get(r.currency) ?? 0) + computeEarnedCents(r.ms, r.rateCents),
    )
  }
  return {
    ms,
    projects: [...byProject]
      .map(([projectId, pms]) => ({ projectId, ms: pms }))
      .sort((a, b) => b.ms - a.ms),
    earned: [...earnedBy]
      .map(([currency, cents]) => ({ currency, cents }))
      .filter((e) => e.cents > 0)
      .sort((a, b) => b.cents - a.cents),
  }
}
