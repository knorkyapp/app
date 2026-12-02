<script setup lang="ts">
import { computed, ref } from 'vue'
import { AlertTriangle, ExternalLink } from '@lucide/vue'
import type { Client } from '@/domain/types'
import type { ClientReport } from '@/utils/monthReport'
import { useInvoiceExport } from '@/composables/useInvoiceExport'
import InvoiceLinesTable from './InvoiceLinesTable.vue'
import InvoiceDateField from './InvoiceDateField.vue'
import type { ProviderId } from '@/integrations/invoicing/types'
import InvoiceProviderChoice from './InvoiceProviderChoice.vue'
import InvoiceSendProgress from './InvoiceSendProgress.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One client's month as a draft invoice in an invoicing tool: what blocks it, the lines
// it would have, and the send. The invoice page around it names the client
// and the month; `close` leaves it.
const props = defineProps<{
  report: ClientReport
  client: Client
  /** "YYYY-MM" */
  monthKey: string
}>()

const emit = defineEmits<{ close: [] }>()

/** The tool picked, when more than one can take the invoice. */
const chosen = ref<ProviderId | null>(null)
/** For every text that names the tool. */
const named = computed(() => ({ provider: provider.value.name }))

const {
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
  available,
  provider,
} = useInvoiceExport({
  report: () => props.report,
  client: () => props.client,
  monthKey: () => props.monthKey,
  chosen: () => chosen.value,
})
</script>

<template>
  <div class="invoice-export stack" data-test="invoice-export">
    <!-- The credential store refused to answer, so "no key is stored" would
         be a guess. Said first, and instead of the blocked notice. -->
    <p
      v-if="checkedKey && keyErrorKey"
      class="notice error"
      data-test="invoice-key-error"
      :data-kind="keyErrorKey === 'invoice.keyStoreUnavailable' ? 'unavailable' : 'unknown'"
    >
      <AlertTriangle :size="15" />
      <span>{{ $t(keyErrorKey, named) }}</span>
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
      <span>{{ $t(blockedKey, named) }}</span>
      <RouterLink
        v-if="blockedReason === 'noKey'"
        to="/settings/integrations"
        data-test="invoice-fix-key"
      >
        {{ $t('invoice.blocked.goSettings') }}
      </RouterLink>
      <RouterLink
        v-else-if="blockedReason === 'noContact' || blockedReason === 'taxType'"
        :to="`/client/${client.id}/edit`"
        data-test="invoice-fix-contact"
      >
        {{ $t('invoice.blocked.goClient') }}
      </RouterLink>
    </p>

    <template v-else-if="prepared">
      <p v-if="historyUnknown && !finished" class="notice warn" data-test="invoice-history-unknown">
        <AlertTriangle :size="15" />
        {{ $t('invoice.historyUnknown', named) }}
      </p>

      <p
        v-if="!previous && deletedOn && !finished"
        class="notice muted small"
        data-test="invoice-previous-deleted"
      >
        {{ $t('invoice.deletedIn', { date: deletedOn, ...named }) }}
      </p>

      <p v-if="previous && !finished" class="notice warn" data-test="invoice-already">
        <AlertTriangle :size="15" />
        {{ $t('invoice.alreadyExported', { date: previous.createdAt.slice(0, 10) }) }}
        <BaseButton
          variant="plain"
          class="linkish"
          data-test="invoice-open-existing"
          @click="openInProvider"
        >
          {{ $t('invoice.openExisting') }}
        </BaseButton>
      </p>

      <InvoiceProviderChoice
        v-if="!finished"
        v-model="chosen"
        :providers="available"
        :selected="provider"
        :disabled="busy"
      />

      <InvoiceDateField v-model="invoiceDate" :disabled="busy || finished" />

      <InvoiceLinesTable
        :lines="prepared.draft.lines"
        :total-cents="prepared.expectedTotalCents"
        :currency="report.currency"
      />

      <p v-if="roundingDiffCents !== 0" class="notice muted small" data-test="invoice-rounding">
        {{
          $t('invoice.roundingNotice', {
            ours: fmt.money(report.earnedCents, report.currency),
            theirs: fmt.money(prepared.expectedTotalCents, report.currency),
            ...named,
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
          {{
            $t('invoice.errors.providerSays', {
              issues: sendError.unexplained.join('; '),
              ...named,
            })
          }}
        </span>
      </p>

      <p v-if="sentInvoiceId && !recordFailed" class="notice ok" data-test="invoice-sent">
        {{ $t('invoice.sent', named) }}
      </p>

      <p v-if="recordFailed" class="notice warn" data-test="invoice-record-failed">
        <AlertTriangle :size="15" />
        {{ $t('invoice.recordedFailed', named) }}
      </p>

      <!-- No "Open in Lexware" beside this one: there is no id to open. -->
      <p v-if="createdUnverifiable" class="notice warn" data-test="invoice-created-unverifiable">
        <AlertTriangle :size="15" />
        {{ $t('invoice.createdUnverifiable', named) }}
      </p>

      <footer class="actions">
        <label v-if="needsConfirm && !finished" class="confirm">
          <input v-model="confirmAgain" type="checkbox" data-test="invoice-confirm-again" />
          {{ $t('invoice.confirmAgain') }}
        </label>
        <span class="spacer" />
        <BaseButton data-test="invoice-close" @click="emit('close')">
          {{ finished ? $t('common.close') : $t('common.cancel') }}
        </BaseButton>
        <BaseButton
          v-if="sentInvoiceId"
          variant="primary"
          class="cta"
          data-test="invoice-open"
          @click="openInProvider"
        >
          <ExternalLink :size="14" />
          {{ $t('invoice.openIn', named) }}
        </BaseButton>
        <BaseButton
          v-else-if="!createdUnverifiable"
          variant="primary"
          class="cta"
          data-test="invoice-send"
          :disabled="!canSend"
          @click="send"
        >
          {{ busy ? $t('invoice.sending') : $t('invoice.createDraftIn', named) }}
        </BaseButton>
      </footer>

      <InvoiceSendProgress
        v-if="busy && phase"
        :provider="provider.name"
        :phase="phase"
        :lines="prepared.draft.lines.length"
      />
    </template>
  </div>
</template>

<style scoped>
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
/* a phone: beside the two buttons the question shrank to a word per line and
   pushed the send button past the card's edge. It takes its own line. */
@media (max-width: 640px) {
  .actions {
    flex-wrap: wrap;
  }
  .confirm {
    flex-basis: 100%;
  }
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
