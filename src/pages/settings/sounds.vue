<script setup lang="ts">
import { Play } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { SOUNDS, SOUND_OFF, type SoundEvent } from '@/sound/catalog'
import { previewSound } from '@/sound/soundEffects'
import SettingRow from '@/components/settings/SettingRow.vue'

const settings = useSettingsStore()

const rows: {
  event: SoundEvent
  id: string
  key: 'startSound' | 'doneSound'
  labelKey: string
  descKey: string
}[] = [
  {
    event: 'start',
    id: 'sound-start',
    key: 'startSound',
    labelKey: 'settings.startSound',
    descKey: 'settings.startSoundDesc',
  },
  {
    event: 'done',
    id: 'sound-done',
    key: 'doneSound',
    labelKey: 'settings.doneSound',
    descKey: 'settings.doneSoundDesc',
  },
]

function preview(key: 'startSound' | 'doneSound') {
  const choice = settings[key]
  if (choice !== SOUND_OFF) previewSound(choice)
}
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.sounds') }}</h2>

    <!-- a div, not a label: the row holds a button besides the select -->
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
        :disabled="settings[row.key] === SOUND_OFF"
        @click="preview(row.key)"
      >
        <Play :size="15" />
      </button>
      <!-- picking a sound plays it, so the choice is judged by ear -->
      <select
        v-model="settings[row.key]"
        :data-test="row.id"
        :aria-label="$t(row.labelKey)"
        @change="preview(row.key)"
      >
        <option :value="SOUND_OFF">{{ $t('settings.sounds.off') }}</option>
        <option v-for="s in SOUNDS" :key="s" :value="s">{{ $t(`settings.sounds.${s}`) }}</option>
      </select>
    </SettingRow>
  </section>
</template>

<style scoped>
.preview {
  display: inline-flex;
  align-items: center;
}
</style>
