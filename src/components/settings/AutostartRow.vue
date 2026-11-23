<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { createLogger } from '@/utils/log'
import SettingRow from '@/components/settings/SettingRow.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

// Desktop only (the page shows it under isTauri). Windows holds this setting,
// not the app's store: the row shows what Windows will really do.
const log = createLogger('settings')
const enabled = ref(false)
const ready = ref(false)
const failed = ref(false)

onMounted(async () => {
  try {
    const { isEnabled } = await import('@tauri-apps/plugin-autostart')
    enabled.value = await isEnabled()
    ready.value = true
  } catch (e) {
    log.error('could not read whether the app starts with Windows', e)
    failed.value = true
  }
})

// The switch shows `enabled`, which changes only once Windows agreed: a
// refused change leaves it where it was.
async function change(wanted: boolean): Promise<void> {
  failed.value = false
  try {
    const { enable, disable } = await import('@tauri-apps/plugin-autostart')
    await (wanted ? enable() : disable())
    enabled.value = wanted
  } catch (e) {
    log.error('could not change whether the app starts with Windows', e)
    failed.value = true
  }
}
</script>

<template>
  <SettingRow id="autostart" label-key="settings.autostart" desc-key="settings.autostartDesc">
    <BaseSwitch
      name="autostart"
      data-test="autostart"
      :model-value="enabled"
      :disabled="!ready"
      @update:model-value="change"
    />
  </SettingRow>
  <p v-if="failed" class="error" role="alert" data-test="autostart-failed">
    {{ $t('settings.autostartFailed') }}
  </p>
</template>
