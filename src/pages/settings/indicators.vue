<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import { CLOCK_STYLES } from '@/styles/clock'
import SettingRow from '@/components/settings/SettingRow.vue'
import LiveClock from '@/components/LiveClock.vue'

// A fixed, recognisable reading for the preview beside the picker: 2h07 shows
// digits, the colon and a leading-zero minute without depending on live state.
const PREVIEW_MS = 2 * 3_600_000 + 7 * 60_000

const settings = useSettingsStore()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.indicators') }}</h2>

    <SettingRow
      id="indicator-color"
      label-key="settings.indicatorColor"
      desc-key="settings.indicatorColorDesc"
    >
      <input
        v-model="settings.indicatorColor"
        type="color"
        class="color"
        data-test="indicator-color"
        :aria-label="$t('settings.indicatorColor')"
      />
    </SettingRow>

    <SettingRow
      id="clock-style"
      label-key="settings.clockStyle"
      desc-key="settings.clockStyleDesc"
      as="div"
    >
      <!-- the preview shows the pick itself, so the choice is judged by eye -->
      <span class="clock-preview" data-test="clock-preview">
        <LiveClock :ms="PREVIEW_MS" :variant="settings.clockStyle" />
      </span>
      <select
        v-model="settings.clockStyle"
        data-test="clock-style"
        :aria-label="$t('settings.clockStyle')"
      >
        <option v-for="c in CLOCK_STYLES" :key="c" :value="c">
          {{ $t(`settings.clockStyles.${c}`) }}
        </option>
      </select>
    </SettingRow>
  </section>
</template>

<style scoped>
.clock-preview {
  display: inline-flex;
  align-items: center;
  color: var(--primary);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  --seg-height: 16px;
}
.color {
  width: 3rem;
  height: 2.25rem;
  padding: 2px;
  cursor: pointer;
}
</style>
