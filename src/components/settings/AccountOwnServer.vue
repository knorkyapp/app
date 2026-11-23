<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useAccountStore, type SelfHostedConfig } from '@/stores/account'
import SettingRow from '@/components/settings/SettingRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

// Settings → Account, signed out: the disclosure for people running their own
// server — the switch to it and its three addresses.
const account = useAccountStore()

// A local copy, so typing in the fields does not rewrite the stored
// configuration on every keystroke and the Save button means something.
const draft = ref<SelfHostedConfig>({ loginUrl: '', clientId: '', apiUrl: '' })
const saved = ref(false)
const advanced = ref<HTMLDetailsElement | null>(null)

onMounted(() => {
  draft.value = { ...account.self }
})

// The store is the source of truth: a load that finishes after mount, or a
// save, must be reflected here rather than overwritten by a stale draft.
watch(
  () => account.self,
  (next) => {
    draft.value = { ...next }
  },
  { deep: true },
)

/** Opens the disclosure (the page's shortcut above it), and scrolls it into view. */
function open() {
  const el = advanced.value
  if (!el) return
  el.open = true
  // Opening it is the point; scrolling is the nicety. Not every environment
  // provides scrollIntoView, and failing to scroll must not swallow the open.
  el.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
}
defineExpose({ open })

async function save() {
  await account.saveSelfHosted(draft.value)
  await account.setMode('self')
  saved.value = true
  setTimeout(() => (saved.value = false), 2000)
}
</script>

<template>
  <details ref="advanced" class="advanced" data-test="sync-advanced">
    <summary data-test="sync-advanced-toggle">{{ $t('settings.accountOwnServer') }}</summary>

    <p class="muted hint">{{ $t('settings.accountOwnServerDesc') }}</p>

    <p v-if="!account.hostedAvailable" class="muted hint" data-test="sync-no-hosted">
      {{ $t('settings.accountNoHosted') }}
    </p>
    <SettingRow
      v-else
      id="sync-mode"
      label-key="settings.accountUseOwnServer"
      desc-key="settings.accountUseOwnServerDesc"
    >
      <BaseSwitch
        data-test="sync-mode"
        :model-value="account.mode === 'self'"
        @update:model-value="(on: boolean) => account.setMode(on ? 'self' : 'hosted')"
      />
    </SettingRow>

    <template v-if="account.mode === 'self'">
      <SettingRow
        id="sync-login-url"
        label-key="settings.accountLoginServer"
        desc-key="settings.accountLoginServerDesc"
        layout="stacked"
      >
        <input
          v-model="draft.loginUrl"
          data-test="sync-login-url"
          type="url"
          inputmode="url"
          placeholder="http://localhost:3001/oidc"
        />
      </SettingRow>

      <SettingRow
        id="sync-client-id"
        label-key="settings.accountAppId"
        desc-key="settings.accountAppIdDesc"
        layout="stacked"
      >
        <input v-model="draft.clientId" data-test="sync-client-id" />
      </SettingRow>

      <SettingRow
        id="sync-api-url"
        label-key="settings.accountDataServer"
        desc-key="settings.accountDataServerDesc"
        layout="stacked"
      >
        <input
          v-model="draft.apiUrl"
          data-test="sync-api-url"
          type="url"
          inputmode="url"
          placeholder="http://localhost:8080"
        />
      </SettingRow>

      <SettingRow id="sync-save" label-key="settings.accountSave" as="div">
        <BaseButton variant="primary" data-test="sync-save" @click="save()">
          {{ saved ? $t('settings.accountSaved') : $t('settings.accountSave') }}
        </BaseButton>
      </SettingRow>
    </template>
  </details>
</template>

<style scoped>
.advanced {
  max-width: 620px;
  margin-top: var(--space-4);
  border-top: 1px solid var(--border);
  padding-top: var(--space-3);
}
.advanced summary {
  cursor: pointer;
  color: var(--text-muted);
  font-size: 0.9rem;
}
.hint {
  max-width: 620px;
  margin: 0;
  font-size: 0.85rem;
}
.advanced > .hint {
  margin-top: var(--space-2);
}
</style>
