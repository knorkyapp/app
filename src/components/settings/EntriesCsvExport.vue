<script setup lang="ts">
import { ref } from 'vue'
import { Download, FileSpreadsheet } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { buildEntriesCsv, loadEntriesCsvData } from '@/backup/entriesCsv'
import { saveTextFile } from '@/utils/saveTextFile'
import { useUiStore } from '@/stores/ui'
import { APP_SLUG } from '@/config/app'
import { clockNow } from '@/utils/clock'
import { backupDatePart } from '@/utils/backupFile'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import { createLogger } from '@/utils/log'

const log = createLogger('csv')

// Every finished time entry as one CSV file, for a spreadsheet or for moving
// to Toggl Track or Clockify (src/backup/entriesCsv.ts).
const { t } = useI18n()
const ui = useUiStore()
const busy = ref(false)
const error = ref<string | null>(null)

async function exportCsv(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const csv = buildEntriesCsv(await loadEntriesCsvData(await getRepository()))
    const name = `${APP_SLUG}-time-entries_${backupDatePart(new Date(clockNow()))}.csv`
    if (await saveTextFile(csv, name)) ui.flashStatus(t('settings.exportCsvSaved'))
  } catch (err) {
    log.error('could not export the time entries', err)
    error.value = t('settings.exportCsvFailed', {
      error: err instanceof Error ? err.message : String(err),
    })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <SettingsCard
    id="backup-export-csv"
    :icon="FileSpreadsheet"
    title-key="settings.exportCsv"
    desc-key="settings.exportCsvDesc"
  >
    <template #action>
      <button
        class="secondary with-icon"
        data-test="export-csv"
        :disabled="busy"
        @click="exportCsv"
      >
        <Download :size="15" />
        {{ busy ? $t('settings.exportCsvRunning') : $t('settings.exportCsvButton') }}
      </button>
    </template>
    <p v-if="error" class="error inset" role="alert" data-test="export-csv-error">{{ error }}</p>
  </SettingsCard>
</template>

<style scoped>
.inset {
  margin: 0 var(--space-3);
}
</style>
