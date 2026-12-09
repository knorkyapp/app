<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Volume2, VolumeX } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { SOUND_OFF } from '@/sound/catalog'
import { announce } from '@/a11y/announcer'
import BaseButton from '@/components/ui/BaseButton.vue'

// The status bar's mute switch. It silences every sound the app makes without
// losing what Settings › Sounds picked. The switch stays on this device: it is
// kept in the local settings, never synced.
const settings = useSettingsStore()
const { t } = useI18n()

// with every moment off there is nothing to mute, so there is no button
const anySound = computed(() =>
  [settings.addSound, settings.startSound, settings.doneSound].some((s) => s !== SOUND_OFF),
)
const label = computed(() => (settings.soundsMuted ? t('nav.unmuteSounds') : t('nav.muteSounds')))

// the palette can flip it too, so the announcement follows the setting, not the click
watch(
  () => settings.soundsMuted,
  (muted) => announce(muted ? t('nav.soundsMuted') : t('nav.soundsOn')),
)
</script>

<template>
  <BaseButton
    v-if="anySound"
    variant="plain"
    class="sb-item"
    data-test="statusbar-mute"
    :title="label"
    :aria-label="label"
    :aria-pressed="settings.soundsMuted"
    @click="settings.soundsMuted = !settings.soundsMuted"
  >
    <component :is="settings.soundsMuted ? VolumeX : Volume2" :size="14" aria-hidden="true" />
  </BaseButton>
</template>
