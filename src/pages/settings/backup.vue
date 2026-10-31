<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Folder,
  FolderOpen,
  History,
  Save,
} from '@lucide/vue'
import { isTauri } from '@/storage'
import { BACKUP_INTERVALS, useBackupStore, type BackupInterval } from '@/stores/backup'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { useSettingsSearch } from '@/composables/useSettingsSearch'
import { formatDate } from '@/utils/datetime'
import SettingRow from '@/components/settings/SettingRow.vue'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import BackupRestore from '@/components/settings/BackupRestore.vue'
import EntriesCsvExport from '@/components/settings/EntriesCsvExport.vue'
import { BACKUP_STRATEGIES } from '@/utils/backupStrategies'

const { t } = useI18n()
const backup = useBackupStore()
const settings = useSettingsStore()
const fmt = useFormat()
const desktop = isTauri()
const search = useSettingsSearch()

onMounted(() => backup.load())

const lastRun = computed(() => {
  if (backup.lastBackupAt === null) return t('settings.backupNever')
  const at = new Date(backup.lastBackupAt)
  const time = fmt.time(at.toISOString())
  return `${formatDate(at.toISOString(), settings.dateFormat, settings.locale)} ${time}`
})

// Icon and tone of the status line: the last run failed, worked, or never ran.
const status = computed(() => {
  if (backup.lastError) return { icon: CircleAlert, tone: 'bad' }
  if (backup.lastBackupAt !== null) return { icon: CircleCheck, tone: 'good' }
  return { icon: CircleDashed, tone: 'none' }
})

const nowHit = computed(() => search.active.value && search.results.value.entries.has('backup-now'))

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
    <div>
      <h2>{{ $t('settings.backup') }}</h2>
      <p class="muted intro">{{ $t('settings.backupDesc') }}</p>
    </div>

    <SettingsCard
      id="backup-enabled"
      :icon="History"
      title-key="settings.backupEnabled"
      desc-key="settings.backupEnabledDesc"
    >
      <template #action>
        <input
          v-model="backup.enabled"
          type="checkbox"
          class="toggle"
          data-test="backup-enabled"
          :aria-label="$t('settings.backupEnabled')"
          :disabled="!desktop"
        />
      </template>

      <SettingRow
        id="backup-folder"
        label-key="settings.backupFolder"
        desc-key="settings.backupFolderDesc"
        as="div"
      >
        <button
          v-if="desktop"
          class="secondary with-icon"
          data-test="backup-choose-folder"
          @click="chooseFolder"
        >
          <FolderOpen :size="15" />
          {{ $t('settings.changeFolder') }}
        </button>
      </SettingRow>
      <div v-if="desktop" class="path" :class="{ empty: !backup.folder }">
        <Folder :size="14" class="path-icon" />
        <code data-test="backup-folder-path">{{
          backup.folder ?? $t('settings.backupNoFolder')
        }}</code>
      </div>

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

      <template #footer>
        <div
          class="status"
          :class="[status.tone, { hit: nowHit }]"
          data-setting="backup-now"
          data-test="backup-status"
        >
          <component :is="status.icon" :size="16" class="status-icon" />
          <div class="status-text">
            <p class="status-line">
              {{ $t('settings.backupLastRun', { when: lastRun }) }}
            </p>
            <code v-if="backup.lastFile" class="file">{{ backup.lastFile }}</code>
            <p v-if="backup.lastError" class="error" data-test="backup-error">
              {{ $t('settings.backupFailed', { error: backup.lastError }) }}
            </p>
          </div>
        </div>
        <button
          class="with-icon"
          data-test="backup-now"
          :disabled="!backup.canRun || backup.running"
          @click="backup.runBackup()"
        >
          <Save :size="15" />
          {{ backup.running ? $t('settings.backupRunning') : $t('settings.backupNow') }}
        </button>
      </template>
    </SettingsCard>

    <template v-if="desktop">
      <BackupRestore />
      <EntriesCsvExport />
    </template>
  </section>
</template>

<style scoped>
.intro {
  margin: 0;
  max-width: 660px;
}
.toggle {
  width: 18px;
  height: 18px;
  margin: 0;
  cursor: pointer;
}
.path {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0 var(--space-3) var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--surface-hover);
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
}
.path code {
  min-width: 0;
  word-break: break-all;
}
.path.empty,
.path-icon {
  color: var(--text-muted);
}
.path-icon {
  flex: none;
}
.status {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  flex: 1 1 240px;
  font-size: 0.85rem;
  border-radius: var(--radius-sm);
}
.status.hit {
  outline: 3px solid var(--primary-soft);
}
.status-icon {
  flex: none;
  margin-top: 2px;
}
.status.good .status-icon {
  color: var(--success);
}
.status.bad .status-icon {
  color: var(--danger);
}
.status.none .status-icon {
  color: var(--text-muted);
}
.status-text {
  min-width: 0;
}
.status-line,
.status .error {
  margin: 0;
}
.file {
  display: block;
  color: var(--text-muted);
  font-size: 0.78rem;
  word-break: break-all;
}
</style>
