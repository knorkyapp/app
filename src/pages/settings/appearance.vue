<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import { ACCENTS, NAMED_THEMES, THEME_LABELS, isBaseMode } from '@/styles/themes'
import SettingRow from '@/components/settings/SettingRow.vue'
import FontSetting from '@/components/settings/FontSetting.vue'
import { CLOCK_STYLES } from '@/styles/clock'
import LiveClock from '@/components/LiveClock.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'

// A fixed, recognisable reading for the clock preview beside the picker: 2h07
// shows digits, the colon and a leading-zero minute without depending on live state.
const PREVIEW_MS = 2 * 3_600_000 + 7 * 60_000

const settings = useSettingsStore()
// only an account whose plan has the dashboard sees its link, so only it can hide it
const { pro: hasDashboard } = useAiChatAvailability()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.appearance') }}</h2>

    <SettingRow id="theme" label-key="settings.themeMode">
      <select v-model="settings.theme" data-test="theme-mode">
        <optgroup :label="$t('settings.modeGroup')">
          <option value="light">{{ $t('settings.light') }}</option>
          <option value="dark">{{ $t('settings.dark') }}</option>
          <option value="system">{{ $t('settings.system') }}</option>
        </optgroup>
        <optgroup :label="$t('settings.themesGroup')">
          <option v-for="t in NAMED_THEMES" :key="t" :value="t">{{ THEME_LABELS[t] }}</option>
        </optgroup>
      </select>
    </SettingRow>

    <SettingRow v-if="isBaseMode(settings.theme)" id="accent" label-key="settings.accent">
      <select v-model="settings.accent" data-test="accent">
        <option v-for="a in ACCENTS" :key="a" :value="a">{{ $t(`settings.accents.${a}`) }}</option>
        <option value="custom">{{ $t('settings.accents.custom') }}</option>
      </select>
      <input
        v-if="settings.accent === 'custom'"
        v-model="settings.customAccent"
        type="color"
        class="color"
        data-test="custom-accent"
        :aria-label="$t('settings.accents.customColor')"
      />
    </SettingRow>

    <FontSetting />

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

    <SettingRow id="show-my-day" label-key="settings.showMyDay" desc-key="settings.showMyDayDesc">
      <BaseSwitch v-model="settings.showMyDay" data-test="show-my-day" />
    </SettingRow>

    <SettingRow
      v-if="hasDashboard"
      id="show-dashboard"
      label-key="settings.showDashboard"
      desc-key="settings.showDashboardDesc"
    >
      <BaseSwitch v-model="settings.showDashboard" data-test="show-dashboard" />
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
