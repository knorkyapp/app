<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { BACKUP_INTERVALS, useBackupStore, type BackupInterval } from '@/stores/backup'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { formatDate } from '@/utils/datetime'
import SettingRow from '@/components/settings/SettingRow.vue'
import BackupRestore from '@/components/settings/BackupRestore.vue'
import EntriesCsvExport from '@/components/settings/EntriesCsvExport.vue'
import { BACKUP_STRATEGIES } from '@/utils/backupStrategies'

const { t } = useI18n()
const backup = useBackupStore()
const settings = useSettingsStore()
const fmt = useFormat()
const desktop = isTauri()

onMounted(() => backup.load())

const lastRun = computed(() => {
  if (backup.lastBackupAt === null) return t('settings.backupNever')
  const at = new Date(backup.lastBackupAt)
  const time = fmt.time(at.toISOString())
  return `${formatDate(at.toISOString(), settings.dateFormat)} ${time}`
})

const intervalLabel = (m: BackupInterval): string =>
  m < 60 ? t('settings.backupEveryMinutes', { n: m }) : t('settings.backupEveryHour')

async function chooseFolder() {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const chosen = await open({
    directory: true,
    multiple: false,
    title: t('settings.backupChooseFolder'),
  })
  if (typeof chosen === 'string') backup.folder = chosen
}
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.backup') }}</h2>
    <p class="muted">{{ $t('settings.backupDesc') }}</p>

    <SettingRow
      id="backup-enabled"
      label-key="settings.backupEnabled"
      desc-key="settings.backupEnabledDesc"
    >
      <input
        v-model="backup.enabled"
        type="checkbox"
        data-test="backup-enabled"
        :disabled="!desktop"
      />
    </SettingRow>

    <SettingRow
      id="backup-folder"
      label-key="settings.backupFolder"
      desc-key="settings.backupFolderDesc"
      as="div"
    >
      <button
        v-if="desktop"
        class="secondary"
        data-test="backup-choose-folder"
        @click="chooseFolder"
      >
        {{ $t('settings.changeFolder') }}
      </button>
    </SettingRow>

    <code v-if="desktop" class="path" data-test="backup-folder-path">
      {{ backup.folder ?? $t('settings.backupNoFolder') }}
    </code>

    <SettingRow
      id="backup-interval"
      label-key="settings.backupInterval"
      desc-key="settings.backupIntervalDesc"
    >
      <select v-model.number="backup.intervalMinutes" data-test="backup-interval">
        <option v-for="m in BACKUP_INTERVALS" :key="m" :value="m">{{ intervalLabel(m) }}</option>
      </select>
    </SettingRow>

    <SettingRow
      id="backup-format"
      label-key="settings.backupFormat"
      desc-key="settings.backupFormatDesc"
    >
      <select v-model="backup.strategyId" data-test="backup-format">
        <option v-for="s in BACKUP_STRATEGIES" :key="s.id" :value="s.id">
          {{ $t(s.labelKey) }}
        </option>
      </select>
    </SettingRow>

    <SettingRow
      id="backup-now"
      label-key="settings.backupNow"
      desc-key="settings.backupNowDesc"
      as="div"
    >
      <button
        class="secondary"
        data-test="backup-now"
        :disabled="!backup.canRun || backup.running"
        @click="backup.runBackup()"
      >
        {{ backup.running ? $t('settings.backupRunning') : $t('settings.backupNow') }}
      </button>
    </SettingRow>

    <p class="muted status" data-test="backup-status">
      {{ $t('settings.backupLastRun', { when: lastRun }) }}
      <template v-if="backup.lastFile">
        — <code>{{ backup.lastFile }}</code></template
      >
    </p>

    <p v-if="backup.lastError" class="error" data-test="backup-error">
      {{ $t('settings.backupFailed', { error: backup.lastError }) }}
    </p>

    <template v-if="desktop">
      <BackupRestore />
      <EntriesCsvExport />
    </template>
  </section>
</template>

<style scoped>
.path {
  display: block;
  padding: var(--space-2) var(--space-3);
  background: var(--surface-hover);
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  word-break: break-all;
}
.status {
  margin: 0;
  font-size: 0.85rem;
}
</style>
