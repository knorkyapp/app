<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArchiveRestore, FileUp, LogOut, TriangleAlert } from '@lucide/vue'
import { useBackupRestore } from '@/composables/useBackupRestore'
import { useAccountStore } from '@/stores/account'
import { useBackupStore } from '@/stores/backup'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { formatDate } from '@/utils/datetime'
import SettingsCard from '@/components/settings/SettingsCard.vue'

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
  return at ? `${formatDate(at, settings.dateFormat, settings.locale)} ${fmt.time(at)}` : ''
})

const busy = computed(
  () => restore.phase.value === 'reading' || restore.phase.value === 'restoring',
)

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
  <SettingsCard
    id="backup-restore"
    :icon="ArchiveRestore"
    title-key="settings.restore"
    desc-key="settings.restoreDesc"
  >
    <template #action>
      <button
        class="secondary with-icon"
        data-test="restore-choose"
        :disabled="account.signedIn || busy"
        @click="pick"
      >
        <FileUp :size="15" />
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
    </template>

    <p v-if="account.signedIn" class="note" data-test="restore-signed-in">
      <LogOut :size="15" class="note-icon" />
      <span>{{ $t('settings.restoreSyncActive') }}</span>
    </p>

    <div
      v-if="restore.phase.value === 'confirm' || restore.phase.value === 'restoring'"
      class="confirm stack"
      data-test="restore-confirm-panel"
    >
      <p class="question">
        <TriangleAlert :size="16" class="warn-icon" />
        <span>{{ $t('settings.restoreQuestion', { when: takenAt }) }}</span>
      </p>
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
      <p class="small" data-test="restore-warning">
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
          class="danger-btn with-icon"
          data-test="restore-confirm"
          :disabled="restore.phase.value === 'restoring'"
          @click="restore.confirm"
        >
          <ArchiveRestore :size="15" />
          {{
            restore.phase.value === 'restoring'
              ? $t('settings.restoreRunning')
              : $t('settings.restoreConfirm')
          }}
        </button>
      </div>
    </div>

    <p v-if="restore.error.value" class="error inset" role="alert" data-test="restore-error">
      {{ restore.error.value }}
    </p>
  </SettingsCard>
</template>

<style scoped>
.hidden-input {
  display: none;
}
.note {
  display: flex;
  gap: var(--space-2);
  margin: 0 var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 0.85rem;
}
.note-icon,
.warn-icon {
  flex: none;
  margin-top: 2px;
}
.confirm {
  gap: var(--space-2);
  margin: 0 var(--space-3);
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--danger) 6%, var(--surface));
}
.question {
  display: flex;
  gap: var(--space-2);
  margin: 0;
  font-weight: 600;
}
.warn-icon {
  color: var(--danger);
}
.small {
  margin: 0;
  font-size: 0.85rem;
}
.actions {
  justify-content: flex-end;
  gap: var(--space-2);
}
.inset {
  margin: 0 var(--space-3);
}
</style>
