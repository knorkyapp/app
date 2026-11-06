<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import CopyButton from '@/components/CopyButton.vue'
import { useClientShareLink } from '@/composables/useClientShareLink'
import type { ShareChoices } from '@/integrations/shareLinks'

// A client's page in the app: the link that shows them their work without an
// account. Signed out there is nothing here: only a synced account's data is
// on the server. Each change of a choice is saved at once; the link stays the
// same, so one already sent keeps working.
const props = defineProps<{ clientId: string }>()
const { t } = useI18n()
const share = useClientShareLink(() => props.clientId)
const { state, link, busy } = share

function thisMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const showAmounts = ref(false)
const showGoals = ref(false)
const startMonth = ref(thisMonth())
const problem = ref<string | null>(null)
const revoking = ref(false)

// What the server holds wins over what this form started with.
watch(link, (saved) => {
  if (!saved) return
  showAmounts.value = saved.showAmounts
  showGoals.value = saved.showGoals
  startMonth.value = saved.startMonth
})

const choices = computed<ShareChoices>(() => ({
  showAmounts: showAmounts.value,
  showGoals: showGoals.value,
  startMonth: startMonth.value,
  timezone: link.value?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
}))

async function save(): Promise<void> {
  problem.value = null
  try {
    await share.save(choices.value)
  } catch {
    problem.value = t('client.share.saveFailed')
  }
}

/** A saved link follows each change; before there is a link, the button saves. */
function changed(): void {
  if (link.value && startMonth.value) void save()
}

async function revoke(): Promise<void> {
  revoking.value = false
  problem.value = null
  try {
    await share.revoke()
  } catch {
    problem.value = t('client.share.revokeFailed')
  }
}

onMounted(share.load)
</script>

<template>
  <div v-if="state !== 'signed-out'" class="card share" data-test="client-share">
    <h2>{{ $t('client.share.title') }}</h2>
    <p class="muted hint">{{ $t('client.share.intro') }}</p>

    <p v-if="state === 'loading'" class="muted hint">{{ $t('common.loading') }}</p>
    <p v-else-if="state === 'paid-plan'" class="muted hint" data-test="client-share-paid-plan">
      {{ $t('client.share.paidPlan') }}
    </p>
    <p v-else-if="state === 'unavailable'" class="muted hint" data-test="client-share-unavailable">
      {{ $t('client.share.unavailable') }}
    </p>
    <p v-else-if="state === 'error'" class="hint" data-test="client-share-error">
      {{ $t('client.share.error') }}
      <button type="button" class="secondary" data-test="client-share-retry" @click="share.load">
        {{ $t('client.share.retry') }}
      </button>
    </p>

    <template v-else>
      <div v-if="link?.url" class="address">
        <code data-test="client-share-url">{{ link.url }}</code>
        <CopyButton :text="link.url" :label="$t('client.share.copy')" />
        <a :href="link.url" target="_blank" rel="noopener" data-test="client-share-preview">
          {{ $t('client.share.preview') }}
        </a>
      </div>
      <p v-else-if="link" class="hint" data-test="client-share-unreadable">
        {{ $t('client.share.unreadable') }}
      </p>

      <label class="choice">
        <input
          v-model="showAmounts"
          type="checkbox"
          name="share-show-amounts"
          autocomplete="off"
          data-test="client-share-amounts"
          :disabled="busy"
          @change="changed"
        />
        {{ $t('client.share.showAmounts') }}
      </label>
      <label class="choice">
        <input
          v-model="showGoals"
          type="checkbox"
          name="share-show-goals"
          autocomplete="off"
          data-test="client-share-goals"
          :disabled="busy"
          @change="changed"
        />
        {{ $t('client.share.showGoals') }}
      </label>
      <label class="month">
        {{ $t('client.share.startMonth') }}
        <input
          v-model="startMonth"
          type="month"
          name="share-start-month"
          autocomplete="off"
          data-test="client-share-start"
          required
          :max="thisMonth()"
          :disabled="busy"
          @change="changed"
        />
      </label>
      <p class="muted hint">{{ $t('client.share.private') }}</p>

      <div class="actions">
        <button
          v-if="!link"
          type="button"
          class="cta"
          data-test="client-share-create"
          :disabled="busy || !startMonth"
          @click="save"
        >
          {{ $t('client.share.create') }}
        </button>
        <button
          v-else
          type="button"
          class="secondary"
          data-test="client-share-revoke"
          :disabled="busy"
          @click="revoking = true"
        >
          {{ $t('client.share.revoke') }}
        </button>
      </div>
      <p v-if="problem" class="error hint" role="alert" data-test="client-share-problem">
        {{ problem }}
      </p>
    </template>

    <ConfirmDialog
      v-if="revoking"
      danger
      :title="$t('client.share.revokeTitle')"
      :message="$t('client.share.revokeMessage')"
      :confirm-label="$t('client.share.revoke')"
      @confirm="revoke"
      @cancel="revoking = false"
    />
  </div>
</template>

<style scoped>
.share {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-6);
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.hint {
  margin: 0;
  font-size: 0.85rem;
}
.address {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
}
code {
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
}
.choice,
.month {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.choice input {
  flex: none;
  width: auto;
}
.month input {
  width: auto;
}
.error {
  color: var(--danger);
}
</style>
