<script setup lang="ts">
import SoundSettingRow from '@/components/settings/SoundSettingRow.vue'
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.sounds') }}</h2>
    <SoundSettingRow
      id="sound-add"
      event="add"
      label-key="settings.addSound"
      desc-key="settings.addSoundDesc"
    />
    <SoundSettingRow
      id="sound-start"
      event="start"
      label-key="settings.startSound"
      desc-key="settings.startSoundDesc"
    />
    <SoundSettingRow
      id="sound-done"
      event="done"
      label-key="settings.doneSound"
      desc-key="settings.doneSoundDesc"
    />
  </section>
</template>
