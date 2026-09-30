<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'

const settings = useSettingsStore()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.clients') }}</h2>

    <SettingRow id="show-archived" label-key="settings.showArchived">
      <input v-model="settings.showArchivedClients" data-test="show-archived" type="checkbox" />
    </SettingRow>
  </section>
</template>
