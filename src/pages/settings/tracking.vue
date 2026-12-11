<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import { isTauri } from '@/storage'
import SettingRow from '@/components/settings/SettingRow.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const settings = useSettingsStore()
// Idle detection needs the OS's idle time; breaks work on the web too.
const desktop = isTauri()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.tracking') }}</h2>

    <!-- tracking, tasks and clients each have a switch or a few: one page, in groups -->
    <h3 class="group">{{ $t('settings.groups.tracking') }}</h3>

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
      v-if="desktop"
      id="long-timer-notice"
      label-key="settings.longTimerNotice"
      desc-key="settings.longTimerNoticeDesc"
    >
      <BaseSwitch v-model="settings.longTimerNoticeEnabled" data-test="long-timer-notice" />
    </SettingRow>

    <SettingRow v-if="desktop" id="long-timer-hours" label-key="settings.longTimerHours">
      <input
        v-model.number="settings.longTimerNoticeHours"
        class="num"
        name="long-timer-hours"
        autocomplete="off"
        data-test="long-timer-hours"
        type="number"
        min="1"
        step="1"
        :disabled="!settings.longTimerNoticeEnabled"
      />
      {{ $t('settings.hours') }}
    </SettingRow>

    <SettingRow
      id="breaks-enabled"
      label-key="settings.breaksEnabled"
      desc-key="settings.breaksEnabledDesc"
    >
      <BaseSwitch v-model="settings.breaksEnabled" data-test="breaks-enabled" />
    </SettingRow>

    <h3 class="group">{{ $t('settings.tasks') }}</h3>
    <SettingRow
      id="coarse-done-grouping"
      label-key="settings.coarseDoneGrouping"
      desc-key="settings.coarseDoneGroupingDesc"
    >
      <BaseSwitch v-model="settings.coarseDoneGrouping" data-test="coarse-done-grouping" />
    </SettingRow>

    <h3 class="group">{{ $t('settings.clients') }}</h3>
    <SettingRow id="show-archived" label-key="settings.showArchived">
      <BaseSwitch v-model="settings.showArchivedClients" data-test="show-archived" />
    </SettingRow>
  </section>
</template>

<style scoped>
.group {
  margin: var(--space-3) 0 0;
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.group:first-of-type {
  margin-top: 0;
}
.num {
  width: 5rem;
}
</style>
