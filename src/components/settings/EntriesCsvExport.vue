<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { buildEntriesCsv, loadEntriesCsvData } from '@/backup/entriesCsv'
import { saveTextFile } from '@/utils/saveTextFile'
import { useUiStore } from '@/stores/ui'
import { APP_SLUG } from '@/config/app'
import { clockNow } from '@/utils/clock'
import { backupDatePart } from '@/utils/backupFile'
import SettingRow from '@/components/settings/SettingRow.vue'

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
    console.error('time entries CSV:', err)
    error.value = t('settings.exportCsvFailed', {
      error: err instanceof Error ? err.message : String(err),
    })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <SettingRow
    id="backup-export-csv"
    label-key="settings.exportCsv"
    desc-key="settings.exportCsvDesc"
    as="div"
  >
    <button class="secondary" data-test="export-csv" :disabled="busy" @click="exportCsv">
      {{ busy ? $t('settings.exportCsvRunning') : $t('settings.exportCsvButton') }}
    </button>
  </SettingRow>
  <p v-if="error" class="error" role="alert" data-test="export-csv-error">{{ error }}</p>
</template>
