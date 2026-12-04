import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Client } from '@/domain/types'
import type { ClientReport } from '@/utils/monthReport'
import { centsForHours } from '@/utils/clientStats'
import { invoiceRows, todayKey, toInvoiceDraft } from '@/utils/report/toInvoiceDraft'
import { providerFor } from '@/integrations/invoicing/registry'
import { featureEnabled } from '@/config/features'
import type { ProviderId } from '@/integrations/invoicing/types'
import { refusedBy } from '@/integrations/lexware/profile'
import { useInvoiceProvider } from '@/composables/useInvoiceProvider'
import { useInvoiceSend } from '@/composables/useInvoiceSend'
import { usePreviousInvoice } from '@/composables/usePreviousInvoice'
import { useInvoiceExportsStore } from '@/stores/invoiceExports'
import { openExternal } from '@/utils/openExternal'
import { useFormat } from '@/composables/useFormat'

export interface InvoiceExportInput {
  report: () => ClientReport
  client: () => Client
  /** "YYYY-MM" */
  monthKey: () => string
  /** The tool the user picked, when more than one can take the invoice. */
  chosen: () => ProviderId | null
}

export type BlockedReason = 'noKey' | 'noContact' | 'taxType' | 'currency' | 'empty' | 'noRate'

const round2 = (n: number): number => Math.round(n * 100) / 100

/**
 * Turning one client's month into a draft invoice in Lexware: whether it can
 * be sent, the draft it would be, and the send itself. The invoice page
 * (InvoiceExport.vue) shows it.
 */
export function useInvoiceExport(input: InvoiceExportInput) {
  const { t } = useI18n()
  const exports = useInvoiceExportsStore()
  const fmt = useFormat()

  const {
    tokens,
    checked: checkedKey,
    keyErrorKey,
    accountTax,
    available,
    provider,
    hasKey,
    check: checkProvider,
  } = useInvoiceProvider(input)
  const {
    busy,
    phase,
    sendError,
    sentInvoiceId,
    sentTo,
    recordFailed,
    createdUnverifiable,
    send: sendDraft,
  } = useInvoiceSend(provider)
  const { previous, deletedOn, check: checkPrevious } = usePreviousInvoice()
  /** False until the earlier invoices have been looked up in their tools. */
  const previousChecked = ref(false)
  /** The invoice date: today unless changed. Empty while the field is cleared. */
  const invoiceDate = ref(todayKey())
  const dateValid = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate.value))
  const confirmAgain = ref(false)
  /**
   * True when the local record of past exports could not be read. Not the same
   * as "this month was never invoiced", and it must not look like it: when we do
   * not know, we assume we might be about to duplicate, and ask.
   */
  const historyUnknown = ref(false)

  onMounted(async () => {
    await exports.load()
    // `load()` parks its failure in `error` instead of throwing. Ignoring it
    // would present a failed read as a clean "never invoiced" month.
    historyUnknown.value = exports.error != null
    await checkProvider()
    await checkPrevious(exports.allFor(input.client().id, input.monthKey()), tokens.value)
    previousChecked.value = true
  })

  const monthLabel = computed(() => fmt.month(input.monthKey()))

  /**
   * Why the send button is not offered. Checked in this order because each later
   * reason only makes sense once the earlier ones are satisfied.
   *
   * The bare reason, not a translated string: it goes on the element as
   * `data-reason` so tests assert on the decision rather than on English copy.
   */
  const blockedReason = computed<BlockedReason | null>(() => {
    // No `checkedKey` gate here: this answers for the state known so far. Whether
    // that state can be trusted yet is `checkedKey`'s question, asked where it
    // matters below; folding it in would leave no way to tell "not blocked" apart
    // from "not checked yet".
    if (!hasKey.value) return 'noKey'
    if (!input.client()[provider.value.contactField]) return 'noContact'
    if (refusedBy(accountTax.value, input.client().taxType)) return 'taxType'
    // Lexware Office takes euros only; the other tools take the client's currency
    if (provider.value.currencies === 'EUR' && input.report().currency !== 'EUR') {
      return 'currency'
    }
    // nothing billable left once tiny and non-billable rows are dropped
    const rows = invoiceRows(input.report())
    if (rows.length === 0) return 'empty'
    // time, but no rate anywhere (task, project, client, workspace): an invoice
    // of 0.00 that would also count as this month's invoice
    const total = rows.reduce(
      (sum, row) => sum + centsForHours(round2(row.ms / 3_600_000), row.rateCents),
      0,
    )
    if (total === 0) return 'noRate'
    return null
  })

  const blockedKey = computed(() => {
    if (!blockedReason.value) return null
    // with the other tools switched on, "no key" names all three
    if (blockedReason.value === 'noKey' && featureEnabled('invoiceTools')) {
      return 'invoice.blocked.noKeyAny'
    }
    return `invoice.blocked.${blockedReason.value}`
  })

  const prepared = computed(() => {
    // While the key check is pending, `blockedKey` can read `null`, yet nothing
    // has been cleared at that point. Gating on `checkedKey` as well keeps
    // `toInvoiceDraft` from running before every check has passed.
    if (!checkedKey.value || !previousChecked.value || blockedKey.value) return null
    return toInvoiceDraft({
      report: input.report(),
      client: input.client(),
      contactId: input.client()[provider.value.contactField],
      monthKey: input.monthKey(),
      unitName: t('invoice.unitHour'),
      title: t('invoice.title'),
      introduction: t('invoice.introduction', { month: monthLabel.value }),
      // the preview needs some date while the field is cleared; the send waits
      invoiceDate: dateValid.value ? invoiceDate.value : todayKey(),
    })
  })

  /**
   * The app computes money from milliseconds; Lexware multiplies the two-decimal
   * hours we send. A cent or two of disagreement is normal and belongs on screen
   * — quietly adjusting a line to force agreement would put a number on an
   * invoice that matches no real work.
   */
  const roundingDiffCents = computed(() =>
    prepared.value === null ? 0 : prepared.value.expectedTotalCents - input.report().earnedCents,
  )

  /**
   * The send is over, one way or another. Both endings retire the button: an
   * invoice exists in Lexware either way, and only the amount we know about it
   * differs.
   */
  const finished = computed(() => sentInvoiceId.value !== null || createdUnverifiable.value)

  /** Either we know this month was invoiced, or we could not find out. Both need
   *  the same explicit confirmation before a second invoice goes out. */
  const needsConfirm = computed(() => previous.value !== null || historyUnknown.value)

  const canSend = computed(
    () =>
      !busy.value &&
      !finished.value &&
      prepared.value !== null &&
      dateValid.value &&
      (!needsConfirm.value || confirmAgain.value),
  )

  async function send() {
    const ready = prepared.value
    if (!ready || !canSend.value) return
    await sendDraft(ready.draft, {
      clientId: input.client().id,
      month: input.monthKey(),
      totalCents: ready.expectedTotalCents,
      currency: input.report().currency,
    })
  }

  /** The invoice just sent, or the earlier one, in the tool it went to. */
  function openInProvider() {
    if (sentInvoiceId.value) {
      void openExternal((sentTo.value ?? provider.value).invoiceUrl(sentInvoiceId.value))
    } else if (previous.value) {
      const tool = providerFor(previous.value.provider as ProviderId)
      void openExternal(tool.invoiceUrl(previous.value.externalId))
    }
  }

  return {
    available,
    provider,
    hasKey,
    checkedKey,
    keyErrorKey,
    previous,
    deletedOn,
    busy,
    phase,
    invoiceDate,
    sendError,
    sentInvoiceId,
    confirmAgain,
    recordFailed,
    createdUnverifiable,
    historyUnknown,
    monthLabel,
    blockedReason,
    blockedKey,
    prepared,
    roundingDiffCents,
    finished,
    needsConfirm,
    canSend,
    send,
    openInProvider,
    fmt,
  }
}
