<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'

const settings = useSettingsStore()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.idle') }}</h2>

    <SettingRow id="idle-threshold" label-key="settings.remindAfter" desc-key="settings.idleDesc">
      <input
        v-model.number="settings.idleThresholdMinutes"
        class="num"
        data-test="idle-threshold"
        type="number"
        min="1"
        step="1"
      />
      {{ $t('settings.minutes') }}
    </SettingRow>

    <SettingRow
      id="breaks-enabled"
      label-key="settings.breaksEnabled"
      desc-key="settings.breaksEnabledDesc"
    >
      <input v-model="settings.breaksEnabled" data-test="breaks-enabled" type="checkbox" />
    </SettingRow>
  </section>
</template>

<style scoped>
.num {
  width: 5rem;
}
</style>
