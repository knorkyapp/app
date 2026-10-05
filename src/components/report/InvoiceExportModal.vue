<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ExternalLink, X } from '@lucide/vue'
import type { Client } from '@/domain/types'
import type { ClientReport } from '@/utils/monthReport'
import { toInvoiceDraft } from '@/utils/report/toInvoiceDraft'
import { createDraftInvoice, invoiceUrl } from '@/integrations/lexware/invoices'
import { LEXWARE_ACCOUNT } from '@/integrations/lexware/client'
import { LexwareApiError, type LexwareLineItem } from '@/integrations/lexware/types'
import { getSecret, SecretUnavailableError } from '@/integrations/secrets'
import { useInvoiceExportsStore } from '@/stores/invoiceExports'
import { useSettingsStore } from '@/stores/settings'
import { openExternal } from '@/utils/openExternal'
import { useFormat } from '@/composables/useFormat'

const props = defineProps<{
  report: ClientReport
  client: Client
  /** "YYYY-MM" */
  monthKey: string
}>()

const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const settings = useSettingsStore()
const exports = useInvoiceExportsStore()
const fmt = useFormat()

/** Lexware currently accepts EUR only. */
const SUPPORTED_CURRENCY = 'EUR'

const hasKey = ref(false)
const checkedKey = ref(false)
const busy = ref(false)
/** The failure's `kind`, kept beside the message so tests and CSS can branch on
 *  the decision instead of on translated copy. */
const errorKind = ref<string | null>(null)
const errorKey = ref<string | null>(null)
/** What Lexware said is wrong, shown under the message: "field: reason". */
const errorIssues = ref<string[]>([])
const sentInvoiceId = ref<string | null>(null)
const confirmAgain = ref(false)
/**
 * True when Lexware accepted the invoice but the local record of that could
 * not be written. The draft is real at that point — treating it as an
 * ordinary failure would invite a second send and produce a duplicate, and
 * because nothing was recorded the "already invoiced" check would not catch
 * it next time either. So this is shown instead of `errorKey`, never both.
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
/** Set when the credential store itself refused to answer. */
const keyErrorKey = ref<string | null>(null)

onMounted(async () => {
  await exports.load()
  // `load()` parks its failure in `error` instead of throwing. Ignoring it
  // would present a failed read as a clean "never invoiced" month.
  historyUnknown.value = exports.error != null
  try {
    hasKey.value = (await getSecret(LEXWARE_ACCOUNT)) !== null
  } catch (err) {
    // `getSecret` throws when there is no OS credential store, and also when
    // the keychain is locked or the prompt was denied. Without this catch the
    // modal keeps a permanently empty body and logs an unhandled rejection.
    keyErrorKey.value =
      err instanceof SecretUnavailableError
        ? 'invoice.keyStoreUnavailable'
        : 'invoice.errors.unknown'
  } finally {
    // Whatever happened, the modal has to say something.
    checkedKey.value = true
  }
})

const monthLabel = computed(() => {
  const [year, month] = props.monthKey.split('-').map(Number)
  if (!year || !month) return props.monthKey
  return new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(
    new Date(year, month - 1, 1),
  )
})

type BlockedReason = 'noKey' | 'noContact' | 'currency' | 'empty'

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
  if (props.report.currency !== SUPPORTED_CURRENCY) return 'currency'
  if (props.report.tasks.length === 0) return 'empty'
  return null
})

const blockedKey = computed(() =>
  blockedReason.value ? `invoice.blocked.${blockedReason.value}` : null,
)

/** The already-sent record for this exact client-month, if there is one. */
const previous = computed(() =>
  checkedKey.value ? exports.latestFor(props.client.id, props.monthKey) : null,
)

const prepared = computed(() => {
  // While the key check is pending, `blockedKey` can read `null`, yet nothing
  // has been cleared at that point. Gating on `checkedKey` as well keeps
  // `toInvoiceDraft` from running before every check has passed.
  if (!checkedKey.value || blockedKey.value) return null
  return toInvoiceDraft({
    report: props.report,
    client: props.client,
    monthKey: props.monthKey,
    unitName: t('invoice.unitHour'),
    title: t('invoice.title'),
    introduction: t('invoice.introduction', { month: monthLabel.value }),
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
    (!needsConfirm.value || confirmAgain.value),
)

const ERROR_KEYS: Record<string, string> = {
  notConfigured: 'invoice.errors.notConfigured',
  unauthorized: 'invoice.errors.unauthorized',
  badRequest: 'invoice.errors.badRequest',
  notFound: 'invoice.errors.notFound',
  notAllowed: 'invoice.errors.notAllowed',
  rateLimited: 'invoice.errors.rateLimited',
  server: 'invoice.errors.server',
  network: 'invoice.errors.network',
}

async function send() {
  const ready = prepared.value
  if (!ready || !canSend.value) return
  busy.value = true
  errorKey.value = null
  errorKind.value = null
  errorIssues.value = []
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
    const kind = err instanceof LexwareApiError ? err.kind : 'unknown'
    errorKind.value = kind
    errorKey.value = ERROR_KEYS[kind] ?? 'invoice.errors.unknown'
    errorIssues.value = err instanceof LexwareApiError ? err.issues : []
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

/**
 * The rate as an integer number of cents, back out of the line item. The
 * mapper writes exactly one of `netAmount` / `grossAmount`, chosen by the
 * client's tax type, and both are that same rate in euros.
 */
const lineRateCents = (item: LexwareLineItem): number =>
  Math.round((item.unitPrice.netAmount ?? item.unitPrice.grossAmount ?? 0) * 100)

/**
 * What Lexware will compute for this line, by the same arithmetic the mapper
 * uses for `expectedTotalCents`. Anything else would print a money column
 * that does not add up to the total underneath it.
 */
const lineTotalCents = (item: LexwareLineItem): number =>
  Math.round(item.quantity * lineRateCents(item))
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
          v-else-if="blockedReason === 'noContact'"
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

        <table class="lines">
          <thead>
            <tr>
              <th>{{ $t('report.task') }}</th>
              <th class="num">{{ $t('report.hours') }}</th>
              <th class="num">{{ $t('invoice.rate') }}</th>
              <th class="num">{{ $t('invoice.lineNet') }}</th>
            </tr>
          </thead>
          <!-- The payload, not the report: the mapper drops any line that
               rounds to zero hours, and a preview that shows a line Lexware
               will never see is a preview of a different invoice. -->
          <tbody>
            <tr
              v-for="(row, index) in prepared.draft.lineItems"
              :key="index"
              data-test="invoice-line"
            >
              <td>
                <div class="task">
                  <span v-if="row.description" class="ident muted">{{ row.description }}</span>
                  <span>{{ row.name }}</span>
                </div>
              </td>
              <td class="num">{{ row.quantity.toFixed(2) }}</td>
              <td class="num">{{ fmt.money(lineRateCents(row), report.currency) }}</td>
              <td class="num" :data-cents="lineTotalCents(row)">
                {{ fmt.money(lineTotalCents(row), report.currency) }}
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th colspan="3">{{ $t('invoice.netTotal') }}</th>
              <th class="num" data-test="invoice-total" :data-cents="prepared.expectedTotalCents">
                {{ fmt.money(prepared.expectedTotalCents, report.currency) }}
              </th>
            </tr>
          </tfoot>
        </table>

        <p v-if="roundingDiffCents !== 0" class="notice muted small" data-test="invoice-rounding">
          {{
            $t('invoice.roundingNotice', {
              ours: fmt.money(report.earnedCents, report.currency),
              lexware: fmt.money(prepared.expectedTotalCents, report.currency),
            })
          }}
        </p>

        <p v-if="errorKey" class="notice error" data-test="invoice-error" :data-kind="errorKind">
          {{ $t(errorKey) }}
          <span v-if="errorIssues.length" class="issues" data-test="invoice-error-issues">
            {{ $t('invoice.errors.lexwareSays', { issues: errorIssues.join('; ') }) }}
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
.lines {
  width: 100%;
  border-collapse: collapse;
}
.lines th,
.lines td {
  text-align: left;
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.lines .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.lines thead th {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.lines tfoot th {
  font-weight: 700;
  border-bottom: none;
}
.task {
  display: flex;
  flex-direction: column;
}
.ident {
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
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
