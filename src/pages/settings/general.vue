<script setup lang="ts">
import { isTauri } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import AppUpdateRow from '@/components/settings/AppUpdateRow.vue'

const settings = useSettingsStore()
const desktop = isTauri()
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

    <AppUpdateRow v-if="desktop" />
  </section>
</template>
