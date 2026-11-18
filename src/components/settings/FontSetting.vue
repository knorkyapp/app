<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings'
import { isTauri } from '@/storage'
import { FONTS, FONT_LABELS, systemFont, systemFontName, type BuiltInFont } from '@/styles/fonts'
import { createLogger } from '@/utils/log'
import SettingRow from './SettingRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const log = createLogger('settings')
const { t } = useI18n()
const settings = useSettingsStore()

const SYSTEM_LABEL_KEYS: Partial<Record<BuiltInFont, string>> = {
  'system-sans': 'settings.fontSystemSans',
  'system-mono': 'settings.fontSystemMono',
}
const builtInLabel = (f: BuiltInFont) => FONT_LABELS[f] ?? t(SYSTEM_LABEL_KEYS[f] ?? '')

// The desktop lists the fonts installed on the computer, read only when asked:
// scanning every font file takes a moment.
const installed = ref<string[] | null>(null)
const listing = ref(false)
async function showInstalled() {
  listing.value = true
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    installed.value = await invoke<string[]>('list_system_fonts')
  } catch (e) {
    log.warn(`listing the installed fonts failed: ${String(e)}`)
    installed.value = []
  } finally {
    listing.value = false
  }
}

/** The installed fonts to offer: the list once read, else the one already chosen. */
const installedOptions = computed(() => {
  const chosen = systemFontName(settings.font)
  const list = installed.value ?? []
  return chosen && !list.includes(chosen) ? [chosen, ...list] : list
})
</script>

<template>
  <SettingRow id="font" label-key="settings.font" as="div">
    <select
      v-model="settings.font"
      name="app-font"
      autocomplete="off"
      :aria-label="$t('settings.font')"
      data-test="font"
    >
      <option v-for="f in FONTS" :key="f" :value="f">{{ builtInLabel(f) }}</option>
      <optgroup v-if="installedOptions.length" :label="$t('settings.fontInstalled')">
        <option v-for="name in installedOptions" :key="name" :value="systemFont(name)">
          {{ name }}
        </option>
      </optgroup>
    </select>
    <BaseButton
      v-if="isTauri() && installed === null"
      :disabled="listing"
      data-test="font-show-installed"
      @click="showInstalled"
    >
      {{ $t('settings.fontShowInstalled') }}
    </BaseButton>
  </SettingRow>
  <p v-if="installed?.length === 0" class="muted font-note" data-test="font-none-installed">
    {{ $t('settings.fontNoneInstalled') }}
  </p>
  <p v-if="settings.fontStatus === 'loading'" class="muted font-note" data-test="font-loading">
    {{ $t('settings.fontLoading') }}
  </p>
  <p v-else-if="settings.fontStatus === 'failed'" class="font-note" data-test="font-failed">
    {{ $t('settings.fontFailed') }}
    <BaseButton variant="ghost" data-test="font-retry" @click="settings.retryFont()">
      {{ $t('settings.fontRetry') }}
    </BaseButton>
  </p>
</template>

<style scoped>
.font-note {
  margin: 0;
  font-size: 0.85rem;
}
</style>
