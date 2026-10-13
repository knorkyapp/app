<script setup lang="ts">
import { computed, ref } from 'vue'
import { useBackupRestore } from '@/composables/useBackupRestore'
import { useAccountStore } from '@/stores/account'
import { useBackupStore } from '@/stores/backup'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { formatDate } from '@/utils/datetime'
import SettingRow from '@/components/settings/SettingRow.vue'

// Restoring a complete backup (.json.gz) over all data. Desktop only, and only
// signed out: signed in, a restore would replace the data on every device.
const restore = useBackupRestore()
const account = useAccountStore()
const backup = useBackupStore()
const settings = useSettingsStore()
const fmt = useFormat()
const picker = ref<HTMLInputElement | null>(null)

const takenAt = computed(() => {
  const at = restore.summary.value?.createdAt
  return at ? `${formatDate(at, settings.dateFormat)} ${fmt.time(at)}` : ''
})

function pick(): void {
  if (picker.value) picker.value.value = ''
  picker.value?.click()
}

function onPicked(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) void restore.choose(file)
}
</script>

<template>
  <SettingRow
    id="backup-restore"
    label-key="settings.restore"
    desc-key="settings.restoreDesc"
    as="div"
  >
    <button
      class="secondary"
      data-test="restore-choose"
      :disabled="
        account.signedIn || restore.phase.value === 'reading' || restore.phase.value === 'restoring'
      "
      @click="pick"
    >
      {{
        restore.phase.value === 'reading'
          ? $t('settings.restoreReading')
          : $t('settings.restoreChoose')
      }}
    </button>
    <input
      ref="picker"
      type="file"
      accept=".gz,.json,application/gzip,application/json"
      class="hidden-input"
      data-test="restore-file"
      @change="onPicked"
    />
  </SettingRow>

  <p v-if="account.signedIn" class="muted small" data-test="restore-signed-in">
    {{ $t('settings.restoreSyncActive') }}
  </p>

  <div
    v-if="restore.phase.value === 'confirm' || restore.phase.value === 'restoring'"
    class="confirm stack"
    data-test="restore-confirm-panel"
  >
    <p class="question">{{ $t('settings.restoreQuestion', { when: takenAt }) }}</p>
    <p class="muted small" data-test="restore-summary">
      {{
        $t('settings.restoreHolds', {
          workspaces: restore.summary.value?.workspaces ?? 0,
          clients: restore.summary.value?.clients ?? 0,
          projects: restore.summary.value?.projects ?? 0,
          tasks: restore.summary.value?.tasks ?? 0,
          entries: restore.summary.value?.entries ?? 0,
        })
      }}
    </p>
    <p class="muted small" data-test="restore-warning">
      {{
        backup.canRun
          ? $t('settings.restoreWarningWithBackup')
          : $t('settings.restoreWarningNoBackup')
      }}
    </p>
    <div class="row actions">
      <button
        class="secondary"
        data-test="restore-cancel"
        :disabled="restore.phase.value === 'restoring'"
        @click="restore.cancel"
      >
        {{ $t('common.cancel') }}
      </button>
      <button
        class="danger-btn"
        data-test="restore-confirm"
        :disabled="restore.phase.value === 'restoring'"
        @click="restore.confirm"
      >
        {{
          restore.phase.value === 'restoring'
            ? $t('settings.restoreRunning')
            : $t('settings.restoreConfirm')
        }}
      </button>
    </div>
  </div>

  <p v-if="restore.error.value" class="error" role="alert" data-test="restore-error">
    {{ restore.error.value }}
  </p>
</template>

<style scoped>
.hidden-input {
  display: none;
}
.confirm {
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.question {
  margin: 0;
  font-weight: 600;
}
.small {
  margin: 0;
  font-size: 0.85rem;
}
.actions {
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
