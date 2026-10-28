import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Client } from '@/domain/types'
import type { ClientReport } from '@/utils/monthReport'
import { todayKey, toInvoiceDraft } from '@/utils/report/toInvoiceDraft'
import {
  availableProviders,
  providerFor,
  offeredProviders,
} from '@/integrations/invoicing/registry'
import { InvoiceApiError, type ProviderId } from '@/integrations/invoicing/types'
import { refusedBy } from '@/integrations/lexware/profile'
import { useInvoiceReadiness } from '@/composables/useInvoiceReadiness'
import { usePreviousInvoice } from '@/composables/usePreviousInvoice'
import { useInvoiceExportsStore } from '@/stores/invoiceExports'
import { openExternal } from '@/utils/openExternal'
import { useFormat } from '@/composables/useFormat'
import { describeSendError, type SendError } from '@/utils/report/invoiceSendError'

export interface InvoiceExportInput {
  report: () => ClientReport
  client: () => Client
  /** "YYYY-MM" */
  monthKey: () => string
  /** The tool the user picked, when more than one can take the invoice. */
  chosen: () => ProviderId | null
}

export type BlockedReason = 'noKey' | 'noContact' | 'taxType' | 'currency' | 'empty'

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
    check: checkTokens,
    checkTax,
  } = useInvoiceReadiness()

  /** The tools that can take this invoice: a token here, a contact for the client. */
  const available = computed(() => availableProviders(input.client(), tokens.value))
  /**
   * The tool the invoice goes to: the one picked, else the first that can take
   * it, else Lexware Office, whose blocked notices then say what is missing.
   */
  const provider = computed(
    () =>
      available.value.find((p) => p.id === input.chosen()) ??
      available.value[0] ??
      // none can take it: a tool with a token, so the notice says to link the
      // client there; with no token at all, Lexware Office, and "connect one"
      offeredProviders().find((p) => tokens.value.has(p.id)) ??
      providerFor('lexware'),
  )
  const hasKey = computed(() => tokens.value.has(provider.value.id))
  watch(provider, (p) => void checkTax(p))
  const { previous, deletedOn, check: checkPrevious } = usePreviousInvoice()
  /** False until the earlier invoices have been looked up in Lexware. */
  const previousChecked = ref(false)
  const busy = ref(false)
  /** The invoice date: today unless changed. Empty while the field is cleared. */
  const invoiceDate = ref(todayKey())
  const dateValid = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate.value))
  /** The last send's failure, translated, with Lexware's own explanation. */
  const sendError = ref<SendError | null>(null)
  const sentInvoiceId = ref<string | null>(null)
  const confirmAgain = ref(false)
  /**
   * True when Lexware accepted the invoice but the local record of that could
   * not be written. The draft is real at that point — treating it as an
   * ordinary failure would invite a second send and produce a duplicate, and
   * because nothing was recorded the "already invoiced" check would not catch
   * it next time either. So this is shown instead of `sendError`, never both.
   */
  const recordFailed = ref(false)
  /**
   * True when Lexware answered 2xx and the response could not be read. The
   * invoice exists and we cannot say which one it is, so there is no permalink
   * to offer — but the send must still retire, for the same reason as
   * `recordFailed`: a retry here creates a second real invoice.
   */
  const createdUnverifiable = ref(false)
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
    await checkTokens()
    await checkTax(provider.value)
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
    if (input.report().tasks.length === 0) return 'empty'
    return null
  })

  const blockedKey = computed(() =>
    blockedReason.value ? `invoice.blocked.${blockedReason.value}` : null,
  )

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
    busy.value = true
    sendError.value = null
    recordFailed.value = false

    // Creating the draft and recording it locally are two different events with
    // two different failure meanings, so they are not allowed to share a catch:
    // once Lexware has accepted the invoice, a later local failure must never be
    // reported as "the send failed" — that draft already exists.
    let created: { id: string }
    try {
      created = await provider.value.createDraft(ready.draft)
    } catch (err) {
      // A 2xx that could not be read is not a failed send: the invoice is real.
      // It goes down the same road as `recordFailed` — button retired, gap
      // disclosed — rather than offering a retry that would duplicate it.
      if (err instanceof InvoiceApiError && err.kind === 'createdUnverifiable') {
        createdUnverifiable.value = true
        busy.value = false
        return
      }
      sendError.value = describeSendError(err, t, provider.value.name)
      busy.value = false
      return
    }

    try {
      // Recorded only after Lexware accepted it and returned an id: a failed send
      // must leave no trace, or the "already invoiced" warning would be raised by
      // an invoice that does not exist.
      await exports.record({
        clientId: input.client().id,
        month: input.monthKey(),
        provider: provider.value.id,
        externalId: created.id,
        totalCents: ready.expectedTotalCents,
        currency: input.report().currency,
      })
    } catch {
      // The invoice is real regardless: it must not be sent again, so the send
      // button still retires. What is missing is only the local guard against a
      // duplicate later, and that gap is disclosed rather than hidden.
      recordFailed.value = true
    } finally {
      sentInvoiceId.value = created.id
      busy.value = false
    }
  }

  /** The invoice just sent, or the earlier one, in the tool it went to. */
  function openInProvider() {
    if (sentInvoiceId.value) {
      void openExternal(provider.value.invoiceUrl(sentInvoiceId.value))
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
