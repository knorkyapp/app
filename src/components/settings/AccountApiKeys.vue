<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useApiKeys } from '@/composables/useApiKeys'
import type { ApiKey, ExpiryDays } from '@/integrations/apiKeys'
import { ApiError } from '@/sync/apiClient'
import ApiKeyCreatedDialog from './ApiKeyCreatedDialog.vue'
import ApiKeyMeta from './ApiKeyMeta.vue'
import ApiKeyNewForm from './ApiKeyNewForm.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Settings → Account → API keys while signed in: the keys scripts call the REST API
// with. A new key is shown once, in a dialog; the list has only its first
// characters. On a plan without the API, a short note instead.
const { t } = useI18n()
const api = useApiKeys()
const { state, keys: list, apiUrl, created, busy } = api

const createError = ref<string | null>(null)
const revoking = ref<ApiKey | null>(null)
const revokeError = ref<string | null>(null)

const openapiUrl = computed(() => (apiUrl.value ? `${apiUrl.value}/openapi.json` : null))

async function create(name: string, days: ExpiryDays, readOnly: boolean): Promise<void> {
  createError.value = null
  try {
    await api.create(name, days, readOnly)
  } catch (err) {
    const tooMany = err instanceof ApiError && err.status === 409
    createError.value = t(tooMany ? 'settings.apiKeys.tooMany' : 'settings.apiKeys.createFailed')
  }
}

async function revoke(): Promise<void> {
  const key = revoking.value
  revoking.value = null
  if (!key) return
  revokeError.value = null
  try {
    await api.revoke(key.id)
  } catch {
    revokeError.value = t('settings.apiKeys.revokeFailed')
    await api.load()
  }
}

onMounted(api.load)
</script>

<template>
  <div v-if="state !== 'signed-out'" class="api-keys" data-test="api-keys">
    <p v-if="state === 'loading'" class="muted hint">{{ $t('settings.apiKeys.loading') }}</p>
    <p v-else-if="state === 'paid-plan'" class="muted hint" data-test="api-keys-paid-plan">
      {{ $t('settings.apiKeys.paidPlan') }}
    </p>
    <p v-else-if="state === 'error'" class="hint" data-test="api-keys-error">
      {{ $t('settings.apiKeys.error') }}
      <BaseButton data-test="api-keys-retry" @click="api.load">
        {{ $t('settings.apiKeys.retry') }}
      </BaseButton>
    </p>
    <template v-else>
      <p class="muted hint">{{ $t('settings.apiKeys.intro') }}</p>
      <dl v-if="apiUrl" class="address">
        <dt>{{ $t('settings.apiKeys.address') }}</dt>
        <dd>
          <code data-test="api-keys-address">{{ apiUrl }}</code>
          <a
            v-if="openapiUrl"
            :href="openapiUrl"
            target="_blank"
            rel="noopener"
            data-test="api-keys-openapi"
            >{{ $t('settings.apiKeys.openapi') }}</a
          >
        </dd>
      </dl>
      <p v-if="list.length === 0" class="muted hint" data-test="api-keys-empty">
        {{ $t('settings.apiKeys.empty') }}
      </p>
      <ul v-else class="list">
        <li v-for="key in list" :key="key.id" class="row" data-test="api-key-row">
          <div class="info">
            <strong>{{ key.name }}</strong>
            <code>kny_{{ key.prefix }}…</code>
            <span v-if="key.readOnly" class="badge" data-test="api-key-read-only">
              {{ $t('settings.apiKeys.readOnlyBadge') }}
            </span>
            <ApiKeyMeta :api-key="key" />
          </div>
          <BaseButton :disabled="busy" data-test="api-key-revoke" @click="revoking = key">
            {{ $t('settings.apiKeys.revoke') }}
          </BaseButton>
        </li>
      </ul>
      <p v-if="revokeError" class="error hint" role="alert" data-test="api-key-revoke-error">
        {{ revokeError }}
      </p>
      <ApiKeyNewForm :busy="busy" @create="create" />
      <p v-if="createError" class="error hint" role="alert" data-test="api-key-create-error">
        {{ createError }}
      </p>
    </template>
    <ConfirmDialog
      v-if="revoking"
      danger
      :title="$t('settings.apiKeys.revokeTitle')"
      :message="$t('settings.apiKeys.revokeMessage', { name: revoking.name })"
      :confirm-label="$t('settings.apiKeys.revoke')"
      @confirm="revoke"
      @cancel="revoking = null"
    />
    <ApiKeyCreatedDialog v-if="created" :api-key="created" @close="api.dismissCreated" />
  </div>
</template>

<style scoped>
.api-keys {
  max-width: 620px;
  margin-top: var(--space-4);
}
.hint {
  margin: 0;
  font-size: 0.85rem;
}
.address {
  margin: var(--space-2) 0;
}
dt {
  font-weight: 500;
}
dd {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
}
code {
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
}
.list {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}
.info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}
.info strong {
  overflow-wrap: anywhere;
}
.badge {
  padding: 0 var(--space-1);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-size: 0.75rem;
  white-space: nowrap;
}
.row button {
  flex: none;
}
.error {
  margin-top: var(--space-2);
  color: var(--danger);
}
</style>
