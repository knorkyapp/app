<script setup lang="ts">
import { isTauri } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import AppUpdateRow from '@/components/settings/AppUpdateRow.vue'
import AutostartRow from '@/components/settings/AutostartRow.vue'
import { telemetry } from '@/telemetry/telemetry'

const settings = useSettingsStore()
const desktop = isTauri()
// Only builds that have somewhere to send them offer the two switches.
const telemetryOffered = telemetry.offered
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.general') }}</h2>

    <SettingRow id="locale" label-key="settings.language" desc-key="settings.languageDesc">
      <select v-model="settings.locale" data-test="locale">
        <option value="en">{{ $t('settings.english') }}</option>
        <option value="de">{{ $t('settings.german') }}</option>
      </select>
    </SettingRow>

    <AutostartRow v-if="desktop" />

    <AppUpdateRow v-if="desktop" />

    <SettingRow
      v-if="desktop"
      id="update-auto-download"
      label-key="update.autoDownload"
      desc-key="update.autoDownloadDesc"
    >
      <input
        v-model="settings.autoDownloadUpdates"
        type="checkbox"
        data-test="update-auto-download"
      />
    </SettingRow>

    <template v-if="telemetryOffered">
      <SettingRow id="share-usage" label-key="privacy.usage" desc-key="privacy.usageDesc">
        <input v-model="settings.shareUsageStats" type="checkbox" data-test="share-usage" />
      </SettingRow>
      <SettingRow id="send-errors" label-key="privacy.errors" desc-key="privacy.errorsDesc">
        <input v-model="settings.sendErrorReports" type="checkbox" data-test="send-errors" />
      </SettingRow>
    </template>
  </section>
</template>
