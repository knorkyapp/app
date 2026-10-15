<script setup lang="ts">
import { Play } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { previewSoundEffect, type SoundEffect } from '@/sound/soundEffects'
import SettingRow from '@/components/settings/SettingRow.vue'

const settings = useSettingsStore()

const rows: {
  effect: SoundEffect
  id: string
  key: 'soundOnStart' | 'soundOnDone'
  labelKey: string
  descKey: string
}[] = [
  {
    effect: 'start',
    id: 'sound-start',
    key: 'soundOnStart',
    labelKey: 'settings.soundOnStart',
    descKey: 'settings.soundOnStartDesc',
  },
  {
    effect: 'done',
    id: 'sound-done',
    key: 'soundOnDone',
    labelKey: 'settings.soundOnDone',
    descKey: 'settings.soundOnDoneDesc',
  },
]
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.sounds') }}</h2>

    <!-- a div, not a label: the row holds a button besides the checkbox -->
    <SettingRow
      v-for="row in rows"
      :id="row.id"
      :key="row.id"
      :label-key="row.labelKey"
      :desc-key="row.descKey"
      as="div"
    >
      <button
        class="ghost preview"
        :data-test="`${row.id}-preview`"
        :title="$t('settings.soundPreview')"
        :aria-label="$t('settings.soundPreview')"
        @click="previewSoundEffect(row.effect)"
      >
        <Play :size="15" />
      </button>
      <input
        v-model="settings[row.key]"
        type="checkbox"
        :data-test="row.id"
        :aria-label="$t(row.labelKey)"
      />
    </SettingRow>
  </section>
</template>

<style scoped>
.preview {
  display: inline-flex;
  align-items: center;
}
</style>
