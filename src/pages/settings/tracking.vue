<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import { isTauri } from '@/storage'
import SettingRow from '@/components/settings/SettingRow.vue'

const settings = useSettingsStore()
// Idle detection needs the OS's idle time; breaks work on the web too.
const desktop = isTauri()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t(desktop ? 'settings.idle' : 'settings.nav.tracking') }}</h2>

    <SettingRow
      v-if="desktop"
      id="idle-threshold"
      label-key="settings.remindAfter"
      desc-key="settings.idleDesc"
    >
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
