import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  InvoiceApiError,
  type InvoiceDraft,
  type InvoiceProvider,
} from '@/integrations/invoicing/types'
import type { NewInvoiceExport } from '@/storage/Repository'
import { useInvoiceExportsStore } from '@/stores/invoiceExports'
import { usePlanStore } from '@/stores/plan'
import { describeSendError, type SendError } from '@/utils/report/invoiceSendError'

/** What a send records, besides the tool and the id it answers with. */
export type SendRecord = Omit<NewInvoiceExport, 'provider' | 'externalId'>

/** `creating`: the tool is making the draft; `recording`: it did, and we note it. */
export type SendPhase = 'creating' | 'recording'

/** After this long, the progress dialog says the tool is slow and asks to wait. */
export const SLOW_SEND_MS = 10_000

/**
 * Sending one draft to an invoicing tool and recording that it went: the
 * state of the last send, and the send itself.
 */
export function useInvoiceSend(provider: Readonly<Ref<InvoiceProvider>>) {
  const { t } = useI18n()
  const exports = useInvoiceExportsStore()

  const busy = ref(false)
  /** The step a running send is on: the tool making the draft, then our record of it. */
  const phase = ref<SendPhase | null>(null)
  /** The last send's failure, translated, with the tool's own explanation. */
  const sendError = ref<SendError | null>(null)
  const sentInvoiceId = ref<string | null>(null)
  /** The tool the last invoice went to, for "Open in …". */
  const sentTo = ref<InvoiceProvider | null>(null)
  /**
   * True when the tool accepted the invoice but the local record of that could
   * not be written. The draft is real at that point — treating it as an
   * ordinary failure would invite a second send and produce a duplicate, and
   * because nothing was recorded the "already invoiced" check would not catch
   * it next time either. So this is shown instead of `sendError`, never both.
   */
  const recordFailed = ref(false)
  /**
   * True when the tool answered 2xx and the response could not be read. The
   * invoice exists and we cannot say which one it is, so there is no permalink
   * to offer — but the send must still retire, for the same reason as
   * `recordFailed`: a retry here creates a second real invoice.
   */
  const createdUnverifiable = ref(false)

  async function send(draft: InvoiceDraft, record: SendRecord): Promise<void> {
    // Checked before the send: once the tool has the invoice, a record the
    // server refuses for the plan would lose the "already invoiced" warning.
    const plan = usePlanStore()
    if (!plan.allows(() => plan.guardClient(record.clientId))) return
    // Taken once: a client edit arriving by sync during the send can change
    // which tool `provider` names, and the invoice must be recorded where it went.
    const tool = provider.value
    busy.value = true
    phase.value = 'creating'
    sendError.value = null
    recordFailed.value = false

    // Creating the draft and recording it locally are two different events with
    // two different failure meanings, so they are not allowed to share a catch:
    // once the tool has accepted the invoice, a later local failure must never
    // be reported as "the send failed" — that draft already exists.
    let created: { id: string }
    try {
      created = await tool.createDraft(draft)
    } catch (err) {
      // A 2xx that could not be read is not a failed send: the invoice is real.
      // It goes down the same road as `recordFailed` — button retired, gap
      // disclosed — rather than offering a retry that would duplicate it.
      if (err instanceof InvoiceApiError && err.kind === 'createdUnverifiable') {
        createdUnverifiable.value = true
      } else {
        sendError.value = describeSendError(err, t, tool.name)
      }
      busy.value = false
      phase.value = null
      return
    }

    try {
      // Recorded only after the tool accepted it and returned an id: a failed
      // send must leave no trace, or the "already invoiced" warning would be
      // raised by an invoice that does not exist.
      phase.value = 'recording'
      await exports.record({ ...record, provider: tool.id, externalId: created.id })
    } catch {
      // The invoice is real regardless: it must not be sent again, so the send
      // button still retires. What is missing is only the local guard against a
      // duplicate later, and that gap is disclosed rather than hidden.
      recordFailed.value = true
    } finally {
      sentInvoiceId.value = created.id
      sentTo.value = tool
      busy.value = false
      phase.value = null
    }
  }

  return { busy, phase, sendError, sentInvoiceId, sentTo, recordFailed, createdUnverifiable, send }
}
