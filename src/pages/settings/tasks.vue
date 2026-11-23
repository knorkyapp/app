<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const settings = useSettingsStore()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.tasks') }}</h2>

    <SettingRow
      id="coarse-done-grouping"
      label-key="settings.coarseDoneGrouping"
      desc-key="settings.coarseDoneGroupingDesc"
    >
      <BaseSwitch v-model="settings.coarseDoneGrouping" data-test="coarse-done-grouping" />
    </SettingRow>
  </section>
</template>
