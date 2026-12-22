<script setup lang="ts">
import { isTauri } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import AppUpdateRow from '@/components/settings/AppUpdateRow.vue'
import AutostartRow from '@/components/settings/AutostartRow.vue'
import { telemetry } from '@/telemetry/telemetry'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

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

    <SettingRow
      v-if="desktop"
      id="close-to-tray"
      label-key="settings.closeToTray"
      desc-key="settings.closeToTrayDesc"
    >
      <BaseSwitch v-model="settings.closeToTray" data-test="close-to-tray" />
    </SettingRow>

    <AppUpdateRow v-if="desktop" />

    <SettingRow
      v-if="desktop"
      id="update-auto-download"
      label-key="update.autoDownload"
      desc-key="update.autoDownloadDesc"
    >
      <BaseSwitch v-model="settings.autoDownloadUpdates" data-test="update-auto-download" />
    </SettingRow>

    <template v-if="telemetryOffered">
      <SettingRow id="share-usage" label-key="privacy.usage" desc-key="privacy.usageDesc">
        <BaseSwitch v-model="settings.shareUsageStats" data-test="share-usage" />
      </SettingRow>
      <SettingRow id="send-errors" label-key="privacy.errors" desc-key="privacy.errorsDesc">
        <BaseSwitch v-model="settings.sendErrorReports" data-test="send-errors" />
      </SettingRow>
    </template>
  </section>
</template>
