import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import { formatClockHM } from '@/utils/duration'
import { formatMoney } from '@/utils/money'
import { agentLabel, type AgentTotals } from '@/utils/agentWork'

const THOUSAND = 1_000
const MILLION = 1_000_000
// a count that would round to "1,000 k" reads as millions instead
const MILLION_FROM = MILLION - 50
/** Between the parts of an agent's line. */
export const LINE_SEPARATOR = ' · '

/**
 * The words and numbers agent work is shown in: its time as h:mm, its tokens
 * compact ("2.1 M" / "2,1 Mio."), its price as an estimate in USD, the
 * currency of the price list. A total with no priced row has no price.
 */
export function useAgentWorkFormat() {
  const { t } = useI18n()
  const { numberLocale } = useFormat()

  const number = (n: number): string =>
    new Intl.NumberFormat(numberLocale.value, { maximumFractionDigits: 1 }).format(n)

  function tokens(n: number): string {
    if (n >= MILLION_FROM) return t('agentWork.millions', { n: number(n / MILLION) })
    if (n >= THOUSAND) return t('agentWork.thousands', { n: number(n / THOUSAND) })
    return number(n)
  }

  const tokensText = (n: number): string => t('agentWork.tokens', { n: tokens(n) })

  /**
   * "≈ $4.20"; "≈ $4.20 (partly priced)" when some of the tokens have no
   * price; null when nothing in the total has a price.
   */
  function price(totals: AgentTotals): string | null {
    if (totals.costUsd === null) return null
    const cents = Math.round(totals.costUsd * 100)
    const key = totals.unpricedTokens > 0 ? 'agentWork.estimatePartial' : 'agentWork.estimate'
    return t(key, { price: formatMoney(cents, 'USD', numberLocale.value) })
  }

  /** ["Claude Code: 1:40", "2.1 M tokens", "≈ $4.20"]: an agent's line, shown
   *  joined by LINE_SEPARATOR, each part kept whole when the line wraps. */
  function lineParts(agent: string, totals: AgentTotals): string[] {
    const parts = [
      `${agentLabel(agent)}: ${formatClockHM(totals.workMs)}`,
      tokensText(totals.tokens),
      price(totals),
    ]
    return parts.filter((p): p is string => p !== null)
  }

  return { time: formatClockHM, tokens, tokensText, price, lineParts }
}
