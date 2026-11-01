<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import { formatDuration } from '@/utils/duration'
import { formatMoney } from '@/utils/money'
import { formatTimeOfDay } from '@/utils/timeOfDay'
import { formatDate, type DateFormat } from '@/utils/datetime'
import {
  DURATION_FORMATS,
  NUMBER_FORMATS,
  resolveHourCycle,
  resolveNumberLocale,
} from '@/utils/formatLocale'

const settings = useSettingsStore()

// Every option label is the formatter's real output for one fixed sample, so
// the list can never drift from what the app will actually show.
const SAMPLE_MS = 90 * 60_000 // 1h 30m
const SAMPLE_AT = new Date(2026, 0, 1, 13, 5).toISOString()

const dateExample = (format: Exclude<DateFormat, 'auto'>) =>
  formatDate(SAMPLE_AT, format, settings.locale)

const timeExample = (setting: '24h' | '12h') =>
  formatTimeOfDay(SAMPLE_AT, { hourCycle: resolveHourCycle(setting), locale: settings.locale })

const durationOptions = computed(() =>
  DURATION_FORMATS.map((style) => ({
    value: style,
    label: formatDuration(SAMPLE_MS, { style, locale: resolveNumberLocale(settings.numberFormat) }),
  })),
)

const numberOptions = computed(() =>
  NUMBER_FORMATS.filter((f) => f !== 'auto').map((locale) => ({
    value: locale,
    label: new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(1234.56),
  })),
)

// what the "automatic" number choice would render right now, so the user sees
// what they are keeping
const autoNumberExample = computed(() => formatMoney(123456, 'EUR', resolveNumberLocale('auto')))
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.datetime') }}</h2>

    <SettingRow
      id="date-format"
      label-key="settings.showDatesAs"
      desc-key="settings.dateFormatDesc"
    >
      <select v-model="settings.dateFormat" data-test="date-format">
        <option value="auto">{{ $t('settings.dateAuto') }}</option>
        <option value="iso">ISO 8601 — {{ dateExample('iso') }}</option>
        <option value="eu">{{ $t('settings.dateEu') }} — {{ dateExample('eu') }}</option>
        <option value="us">{{ $t('settings.dateUs') }} — {{ dateExample('us') }}</option>
      </select>
    </SettingRow>

    <SettingRow
      id="time-format"
      label-key="settings.showTimesAs"
      desc-key="settings.timeFormatDesc"
    >
      <select v-model="settings.timeFormat" data-test="time-format">
        <option value="auto">{{ $t('settings.timeAuto') }}</option>
        <option value="24h">{{ $t('settings.hour24') }} — {{ timeExample('24h') }}</option>
        <option value="12h">{{ $t('settings.hour12') }} — {{ timeExample('12h') }}</option>
      </select>
    </SettingRow>

    <SettingRow id="week-start" label-key="settings.weekStartsOn" desc-key="settings.weekStartDesc">
      <select v-model="settings.weekStart" data-test="week-start">
        <option value="monday">{{ $t('settings.monday') }}</option>
        <option value="sunday">{{ $t('settings.sunday') }}</option>
      </select>
    </SettingRow>

    <SettingRow
      id="duration-format"
      label-key="settings.showDurationsAs"
      desc-key="settings.durationFormatDesc"
    >
      <select v-model="settings.durationFormat" data-test="duration-format">
        <option v-for="o in durationOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </SettingRow>

    <SettingRow
      id="number-format"
      label-key="settings.numbersAndCurrency"
      desc-key="settings.numberFormatDesc"
    >
      <select v-model="settings.numberFormat" data-test="number-format">
        <option value="auto">{{ $t('settings.numberAuto') }} — {{ autoNumberExample }}</option>
        <option v-for="o in numberOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </SettingRow>
  </section>
</template>
