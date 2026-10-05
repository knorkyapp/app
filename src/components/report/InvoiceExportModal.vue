<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ExternalLink, X } from '@lucide/vue'
import type { Client } from '@/domain/types'
import type { ClientReport } from '@/utils/monthReport'
import { todayKey, toInvoiceDraft } from '@/utils/report/toInvoiceDraft'
import { createDraftInvoice, invoiceUrl } from '@/integrations/lexware/invoices'
import { LexwareApiError } from '@/integrations/lexware/types'
import { refusedBy } from '@/integrations/lexware/profile'
import { useLexwareReadiness } from '@/composables/useLexwareReadiness'
import { usePreviousInvoice } from '@/composables/usePreviousInvoice'
import { useInvoiceExportsStore } from '@/stores/invoiceExports'
import { openExternal } from '@/utils/openExternal'
import { useFormat } from '@/composables/useFormat'
import { describeSendError, type SendError } from '@/utils/report/invoiceSendError'
import InvoiceLinesTable from './InvoiceLinesTable.vue'
import InvoiceDateField from './InvoiceDateField.vue'

const props = defineProps<{
  report: ClientReport
  client: Client
  /** "YYYY-MM" */
  monthKey: string
}>()

const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const exports = useInvoiceExportsStore()
const fmt = useFormat()

/** Lexware currently accepts EUR only. */
const SUPPORTED_CURRENCY = 'EUR'

const {
  hasKey,
  checked: checkedKey,
  keyErrorKey,
  accountTax,
  check: checkLexware,
} = useLexwareReadiness()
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
  await checkLexware()
  await checkPrevious(exports.allFor(props.client.id, props.monthKey), hasKey.value)
  previousChecked.value = true
})

const monthLabel = computed(() => fmt.month(props.monthKey))

type BlockedReason = 'noKey' | 'noContact' | 'taxType' | 'currency' | 'empty'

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
  if (!props.client.lexwareContactId) return 'noContact'
  if (refusedBy(accountTax.value, props.client.taxType)) return 'taxType'
  if (props.report.currency !== SUPPORTED_CURRENCY) return 'currency'
  if (props.report.tasks.length === 0) return 'empty'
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
    report: props.report,
    client: props.client,
    monthKey: props.monthKey,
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
  prepared.value === null ? 0 : prepared.value.expectedTotalCents - props.report.earnedCents,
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
  let created: Awaited<ReturnType<typeof createDraftInvoice>>
  try {
    created = await createDraftInvoice(ready.draft)
  } catch (err) {
    // A 2xx that could not be read is not a failed send: the invoice is real.
    // It goes down the same road as `recordFailed` — button retired, gap
    // disclosed — rather than offering a retry that would duplicate it.
    if (err instanceof LexwareApiError && err.kind === 'createdUnverifiable') {
      createdUnverifiable.value = true
      busy.value = false
      return
    }
    sendError.value = describeSendError(err, t)
    busy.value = false
    return
  }

  try {
    // Recorded only after Lexware accepted it and returned an id: a failed send
    // must leave no trace, or the "already invoiced" warning would be raised by
    // an invoice that does not exist.
    await exports.record({
      clientId: props.client.id,
      month: props.monthKey,
      provider: 'lexware',
      externalId: created.id,
      totalCents: ready.expectedTotalCents,
      currency: props.report.currency,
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

function openInLexware() {
  const id = sentInvoiceId.value ?? previous.value?.externalId
  if (id) void openExternal(invoiceUrl(id))
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <section class="modal stack" role="dialog" aria-modal="true" data-test="invoice-modal">
      <header class="head">
        <div class="title">
          <h2>{{ $t('invoice.exportTitle') }}</h2>
          <span class="muted">{{ client.name }} · {{ monthLabel }}</span>
        </div>
        <button type="button" class="icon" :aria-label="$t('common.close')" @click="emit('close')">
          <X :size="16" />
        </button>
      </header>

      <!-- The credential store refused to answer, so "no key is stored" would
           be a guess. Said first, and instead of the blocked notice. -->
      <p
        v-if="checkedKey && keyErrorKey"
        class="notice error"
        data-test="invoice-key-error"
        :data-kind="keyErrorKey === 'invoice.keyStoreUnavailable' ? 'unavailable' : 'unknown'"
      >
        <AlertTriangle :size="15" />
        <span>{{ $t(keyErrorKey) }}</span>
      </p>

      <!-- Each blocked reason carries the way out of it, not just the diagnosis:
           being told "no key" with no route to the key field is a dead end. -->
      <p
        v-else-if="checkedKey && blockedKey"
        class="notice warn"
        data-test="invoice-blocked"
        :data-reason="blockedReason"
      >
        <AlertTriangle :size="15" />
        <span>{{ $t(blockedKey) }}</span>
        <RouterLink
          v-if="blockedReason === 'noKey'"
          to="/settings/integrations"
          data-test="invoice-fix-key"
          @click="emit('close')"
        >
          {{ $t('invoice.blocked.goSettings') }}
        </RouterLink>
        <RouterLink
          v-else-if="blockedReason === 'noContact' || blockedReason === 'taxType'"
          :to="`/client/${client.id}/edit`"
          data-test="invoice-fix-contact"
          @click="emit('close')"
        >
          {{ $t('invoice.blocked.goClient') }}
        </RouterLink>
      </p>

      <template v-else-if="prepared">
        <p
          v-if="historyUnknown && !finished"
          class="notice warn"
          data-test="invoice-history-unknown"
        >
          <AlertTriangle :size="15" />
          {{ $t('invoice.historyUnknown') }}
        </p>

        <p
          v-if="!previous && deletedOn && !finished"
          class="notice muted small"
          data-test="invoice-previous-deleted"
        >
          {{ $t('invoice.deletedInLexware', { date: deletedOn }) }}
        </p>

        <p v-if="previous && !finished" class="notice warn" data-test="invoice-already">
          <AlertTriangle :size="15" />
          {{ $t('invoice.alreadyExported', { date: previous.createdAt.slice(0, 10) }) }}
          <button
            type="button"
            class="linkish"
            data-test="invoice-open-existing"
            @click="openInLexware"
          >
            {{ $t('invoice.openExisting') }}
          </button>
        </p>

        <InvoiceDateField v-model="invoiceDate" :disabled="busy || finished" />

        <InvoiceLinesTable
          :items="prepared.draft.lineItems"
          :total-cents="prepared.expectedTotalCents"
          :currency="report.currency"
        />

        <p v-if="roundingDiffCents !== 0" class="notice muted small" data-test="invoice-rounding">
          {{
            $t('invoice.roundingNotice', {
              ours: fmt.money(report.earnedCents, report.currency),
              lexware: fmt.money(prepared.expectedTotalCents, report.currency),
            })
          }}
        </p>

        <p
          v-if="sendError"
          class="notice error"
          data-test="invoice-error"
          :data-kind="sendError.kind"
        >
          {{ sendError.message }}
          <span v-for="(line, i) in sendError.explained" :key="i" class="issues">{{ line }}</span>
          <span v-if="sendError.unexplained.length" class="issues" data-test="invoice-error-issues">
            {{ $t('invoice.errors.lexwareSays', { issues: sendError.unexplained.join('; ') }) }}
          </span>
        </p>

        <p v-if="sentInvoiceId && !recordFailed" class="notice ok" data-test="invoice-sent">
          {{ $t('invoice.sent') }}
        </p>

        <p v-if="recordFailed" class="notice warn" data-test="invoice-record-failed">
          <AlertTriangle :size="15" />
          {{ $t('invoice.recordedFailed') }}
        </p>

        <!-- No "Open in Lexware" beside this one: there is no id to open. -->
        <p v-if="createdUnverifiable" class="notice warn" data-test="invoice-created-unverifiable">
          <AlertTriangle :size="15" />
          {{ $t('invoice.createdUnverifiable') }}
        </p>

        <footer class="actions">
          <label v-if="needsConfirm && !finished" class="confirm">
            <input v-model="confirmAgain" type="checkbox" data-test="invoice-confirm-again" />
            {{ $t('invoice.confirmAgain') }}
          </label>
          <span class="spacer" />
          <button type="button" @click="emit('close')">
            {{ finished ? $t('common.close') : $t('common.cancel') }}
          </button>
          <button
            v-if="sentInvoiceId"
            type="button"
            class="cta"
            data-test="invoice-open"
            @click="openInLexware"
          >
            <ExternalLink :size="14" />
            {{ $t('invoice.openInLexware') }}
          </button>
          <button
            v-else-if="!createdUnverifiable"
            type="button"
            class="cta"
            data-test="invoice-send"
            :disabled="!canSend"
            @click="send"
          >
            {{ busy ? $t('invoice.sending') : $t('invoice.createDraft') }}
          </button>
        </footer>
      </template>
    </section>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  background: rgb(0 0 0 / 45%);
  padding: var(--space-4);
}
.modal {
  width: min(720px, 100%);
  max-height: 85vh;
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  padding: var(--space-4);
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}
.head h2 {
  margin: 0;
  font-size: 1.05rem;
}
.title {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.icon,
.linkish {
  background: none;
  border: none;
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.linkish {
  color: var(--primary);
  text-decoration: underline;
}
.notice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
}
.notice.warn {
  border-color: var(--warn, #e8a13c);
}
.notice.error {
  flex-wrap: wrap;
  border-color: var(--danger, #d23b3b);
  color: var(--danger, #d23b3b);
}
/* its own line under the message: field paths are long and unbroken */
.issues {
  flex-basis: 100%;
  font-size: 0.8rem;
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.spacer {
  flex: 1;
}
.confirm {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.85rem;
  color: var(--text-muted);
  cursor: pointer;
}
.actions button {
  padding: var(--space-2) var(--space-4);
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
}
.actions button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
