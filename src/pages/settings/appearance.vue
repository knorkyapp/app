<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import { ACCENTS, NAMED_THEMES, THEME_LABELS, isBaseMode } from '@/styles/themes'
import { FONTS, FONT_LABELS } from '@/styles/fonts'
import SettingRow from '@/components/settings/SettingRow.vue'

const settings = useSettingsStore()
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

    <SettingRow id="font" label-key="settings.font">
      <select v-model="settings.font" data-test="font">
        <option v-for="f in FONTS" :key="f" :value="f">{{ FONT_LABELS[f] }}</option>
      </select>
    </SettingRow>
  </section>
</template>

<style scoped>
.color {
  width: 3rem;
  height: 2.25rem;
  padding: 2px;
  cursor: pointer;
}
</style>
