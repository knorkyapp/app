<script setup lang="ts">
// Danger Zone: delete the whole account, sign-in included (type-to-confirm).
// Shown only while signed in to a server that can delete accounts
// (`canDeleteAccount` in its `GET /account` answer).
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import DangerRow from '@/components/danger/DangerRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { deleteAccount, WaitingChangesError } from '@/composables/useAccountDataWipe'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { openExternal } from '@/utils/openExternal'

const { t } = useI18n()
const account = useAccountStore()
const plan = usePlanStore()
const shown = computed(() => account.signedIn && plan.canDeleteAccount)

const confirming = ref(false)
const confirmText = ref('')
const deleting = ref(false)
const error = ref('')
const confirmWord = computed(() => t('settings.deleteAccountConfirmWord'))
const canDelete = computed(() => confirmText.value.trim() === confirmWord.value)

function cancel() {
  confirming.value = false
  confirmText.value = ''
  error.value = ''
}

async function run() {
  if (!canDelete.value || deleting.value) return
  deleting.value = true
  error.value = ''
  try {
    await deleteAccount()
  } catch (e) {
    error.value =
      e instanceof WaitingChangesError
        ? t('settings.dropAccountDataWaiting', { n: e.pending })
        : t('settings.deleteAccountFailed', {
            message: e instanceof Error ? e.message : String(e),
          })
    deleting.value = false
    return
  }
  // signed out and empty: start the app afresh
  window.location.reload()
}
</script>

<template>
  <template v-if="shown">
    <DangerRow
      data-setting="delete-account"
      :title="$t('settings.deleteAccount')"
      :hint="$t('settings.deleteAccountDesc')"
    >
      <BaseButton
        v-if="!confirming"
        variant="danger"
        data-test="delete-account"
        @click="confirming = true"
      >
        {{ $t('settings.deleteAccount') }}
      </BaseButton>
    </DangerRow>

    <div v-if="confirming" class="confirm stack">
      <p v-if="plan.manageUrl" class="muted small" data-test="delete-account-plan">
        {{ $t('settings.deleteAccountPlan') }}
        <BaseButton variant="ghost" size="sm" @click="openExternal(plan.manageUrl)">
          {{ $t('settings.deleteAccountManagePlan') }}
        </BaseButton>
      </p>
      <label class="row confirm-row">
        {{ $t('settings.dropConfirmPrompt', { word: confirmWord }) }}
        <input
          v-model="confirmText"
          name="delete-account-confirm"
          data-test="delete-account-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <p v-if="error" class="muted small error" data-test="delete-account-error">{{ error }}</p>
      <div class="row confirm-actions">
        <BaseButton data-test="delete-account-cancel" @click="cancel">
          {{ $t('common.cancel') }}
        </BaseButton>
        <BaseButton
          variant="danger"
          data-test="delete-account-confirm"
          :disabled="!canDelete || deleting"
          @click="run"
        >
          {{ $t('settings.deleteAccountConfirm') }}
        </BaseButton>
      </div>
    </div>
  </template>
</template>

<style scoped>
.small {
  font-size: 0.85rem;
  margin: var(--space-1) 0 0;
}
.confirm {
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--danger) 7%, transparent);
}
.confirm-row input {
  width: 12rem;
}
.error {
  color: var(--danger);
}
.confirm-actions {
  justify-content: flex-end;
}
</style>
