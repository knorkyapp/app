<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { needsResync, pendingCount } from '@/utils/syncErrors'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'
import DangerRow from '@/components/danger/DangerRow.vue'
import DeleteAccountRow from '@/components/danger/DeleteAccountRow.vue'
import { useAccountStore } from '@/stores/account'
import { deleteAccountData, WaitingChangesError } from '@/composables/useAccountDataWipe'
import BaseButton from '@/components/ui/BaseButton.vue'

const { t } = useI18n()
// Signed in, this device's data is the account's: deleting it means deleting
// the account's data, from every device, on the server (see
// useAccountDataWipe). Signed out, only this device's copy goes.
const account = useAccountStore()
const accountWide = computed(() => account.signedIn)

// Danger Zone: drop all data (type-to-confirm)
const confirmingWipe = ref(false)
const wipeConfirmText = ref('')
const wiping = ref(false)
const wipeError = ref('')
const confirmWord = computed(() => t('settings.dropConfirmWord'))
const canWipe = computed(() => wipeConfirmText.value.trim() === confirmWord.value)

function cancelWipe() {
  confirmingWipe.value = false
  wipeConfirmText.value = ''
  wipeError.value = ''
}

async function dropAllData() {
  if (!canWipe.value || wiping.value) return
  wiping.value = true
  wipeError.value = ''
  try {
    if (accountWide.value) await deleteAccountData()
    else await (await getRepository()).wipeAllData()
  } catch (e) {
    // Signed in: a wipe would queue a delete for every row and take the data
    // with it on every other device, so the Rust side refuses it outright
    // (db::SYNC_ACTIVE_WIPE) instead of reloading into an empty app.
    const message = e instanceof Error ? e.message : String(e)
    if (e instanceof WaitingChangesError) {
      wipeError.value = t('settings.dropAccountDataWaiting', { n: e.pending })
    } else if (accountWide.value) {
      wipeError.value = t('settings.dropAccountDataFailed', { message })
    } else {
      wipeError.value = message.startsWith('SYNC_ACTIVE')
        ? t('settings.dropAllDataSignedIn')
        : message
    }
    wiping.value = false
    return
  }
  // hard reset of all in-memory state (sidebar, stores, running timer) after the wipe
  window.location.reload()
}

// Dev tool: drop & recreate all tables (repairs local schema drift)
const isDev = import.meta.env.DEV
const confirmingRebuild = ref(false)
const rebuilding = ref(false)
// Changes waiting to upload refused the rebuild (`PENDING:<n>`): the same
// choice as signing out, see SyncPendingDialog.
const rebuildPending = ref<number | null>(null)
const rebuildError = ref('')

async function rebuildDatabase(force = false) {
  if (rebuilding.value) return
  rebuilding.value = true
  rebuildError.value = ''
  const repo = await getRepository()
  try {
    await repo.rebuildDatabase(force)
  } catch (e) {
    const pending = pendingCount(e)
    // The tables were rebuilt, only the server's state could not be
    // forgotten: after the reload the status offers the resync that fixes it.
    if (pending === null && needsResync(e)) {
      window.location.reload()
      return
    }
    rebuildPending.value = pending
    const message = e instanceof Error ? e.message : String(e)
    // A newer version wrote the file (`NEWER_SCHEMA_REBUILD` in src-tauri)
    if (pending === null)
      rebuildError.value = message.includes('NEWER_SCHEMA')
        ? t('settings.rebuildNewerSchema')
        : message
    rebuilding.value = false
    return
  }
  window.location.reload()
}
</script>

<template>
  <section class="section stack danger-zone">
    <h2>{{ $t('settings.dangerZone') }}</h2>
    <p class="muted">{{ $t('settings.dangerZoneDesc') }}</p>

    <DangerRow
      data-setting="drop-all-data"
      :title="accountWide ? $t('settings.dropAccountData') : $t('settings.dropAllData')"
      :hint="accountWide ? $t('settings.dropAccountDataDesc') : $t('settings.dropAllDataDesc')"
    >
      <BaseButton
        v-if="!confirmingWipe"
        variant="danger"
        data-test="drop-data"
        @click="confirmingWipe = true"
      >
        {{ accountWide ? $t('settings.dropAccountData') : $t('settings.dropAllData') }}
      </BaseButton>
    </DangerRow>

    <div v-if="confirmingWipe" class="confirm stack">
      <label class="row confirm-row">
        {{ $t('settings.dropConfirmPrompt', { word: confirmWord }) }}
        <input
          v-model="wipeConfirmText"
          data-test="drop-confirm-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <p v-if="wipeError" class="muted small wipe-error" data-test="drop-error">{{ wipeError }}</p>
      <div class="row confirm-actions">
        <BaseButton data-test="drop-cancel" @click="cancelWipe">
          {{ $t('common.cancel') }}
        </BaseButton>
        <BaseButton
          variant="danger"
          data-test="drop-confirm"
          :disabled="!canWipe || wiping"
          @click="dropAllData"
        >
          {{ $t('settings.confirmDrop') }}
        </BaseButton>
      </div>
    </div>

    <DeleteAccountRow />

    <!-- dev-only: rebuild the database schema -->
    <DangerRow
      v-if="isDev"
      data-test="rebuild-row"
      data-setting="rebuild-db"
      :title="$t('settings.rebuildDb')"
      :hint="$t('settings.rebuildDbDesc')"
    >
      <BaseButton
        v-if="!confirmingRebuild"
        variant="danger"
        data-test="rebuild-db"
        @click="confirmingRebuild = true"
      >
        {{ $t('settings.rebuildDb') }}
      </BaseButton>
    </DangerRow>

    <div v-if="isDev && confirmingRebuild" class="confirm stack">
      <p class="muted small">{{ $t('settings.rebuildDbConfirm') }}</p>
      <div class="row confirm-actions">
        <BaseButton data-test="rebuild-cancel" @click="confirmingRebuild = false">
          {{ $t('common.cancel') }}
        </BaseButton>
        <BaseButton
          variant="danger"
          data-test="rebuild-confirm"
          :disabled="rebuilding"
          @click="rebuildDatabase()"
        >
          {{ $t('settings.rebuildDb') }}
        </BaseButton>
      </div>
      <p v-if="rebuildError" class="muted small wipe-error" data-test="rebuild-error">
        {{ rebuildError }}
      </p>
    </div>

    <SyncPendingDialog
      v-if="rebuildPending !== null"
      action="rebuild"
      :pending="rebuildPending"
      :busy="rebuilding"
      @proceed="rebuildDatabase(false)"
      @force="rebuildDatabase(true)"
      @cancel="rebuildPending = null"
    />
  </section>
</template>

<style scoped>
/* the one section that keeps a box: the red frame is the warning */
.danger-zone {
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border));
  border-radius: var(--radius);
  padding: var(--space-4);
}
.danger-zone h2 {
  color: var(--danger);
}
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
.wipe-error {
  color: var(--danger);
}
.confirm-actions {
  justify-content: flex-end;
}
</style>
