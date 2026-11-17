<script setup lang="ts">
import { computed, ref } from 'vue'
import { Play } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { SOUNDS, SOUND_CUSTOM, SOUND_OFF, SOUND_SETTINGS, type SoundEvent } from '@/sound/catalog'
import { previewCustomSound, previewSound } from '@/sound/soundEffects'
import { useCustomSound } from '@/composables/useCustomSound'
import SettingRow from './SettingRow.vue'
import CustomSoundFiles from './CustomSoundFiles.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  event: SoundEvent
  /** Must match a SettingEntry id in src/settings/entries.ts. */
  id: string
  labelKey: string
  descKey: string
}>()

const settings = useSettingsStore()
const choice = computed({
  get: () => settings[SOUND_SETTINGS[props.event]],
  set: (v) => (settings[SOUND_SETTINGS[props.event]] = v),
})
const { files, issues, busy, loaded, add, remove: removeFile } = useCustomSound(props.event)
const fileInput = ref<HTMLInputElement | null>(null)
const hasFiles = computed(() => files.value.length > 0)

const canPreview = computed(
  () => choice.value !== SOUND_OFF && (choice.value !== SOUND_CUSTOM || hasFiles.value),
)

// With own files, the button plays one at random, as the moment itself does.
function preview() {
  if (choice.value === SOUND_CUSTOM) void previewCustomSound(props.event)
  else if (choice.value !== SOUND_OFF) previewSound(choice.value)
}

// Picking a sound plays it, so the choice is judged by ear. Picking "own
// sounds" with no file yet goes straight to choosing some, once the stored
// files are read: before, every moment looks as if it had none.
async function onPick() {
  if (choice.value === SOUND_CUSTOM) await loaded
  if (choice.value === SOUND_CUSTOM && !hasFiles.value) fileInput.value?.click()
  else preview()
}

async function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const picked = [...(input.files ?? [])]
  input.value = '' // the same files again must fire change again
  if (!picked.length) return
  const added = await add(picked)
  // one of the new files, so the pick is heard
  if (added.length) void previewCustomSound(props.event, added[0].id)
}

async function remove(id: string) {
  await removeFile(id)
  if (!issues.value.length && !hasFiles.value) choice.value = SOUND_OFF
}
</script>

<template>
  <div class="sound-setting">
    <!-- a div, not a label: the row holds a button besides the select -->
    <SettingRow :id="id" :label-key="labelKey" :desc-key="descKey" as="div">
      <BaseButton
        variant="ghost"
        class="preview"
        :data-test="`${id}-preview`"
        :title="$t('settings.soundPreview')"
        :aria-label="$t('settings.soundPreview')"
        :disabled="!canPreview"
        @click="preview"
      >
        <Play :size="15" />
      </BaseButton>
      <select v-model="choice" :data-test="id" :aria-label="$t(labelKey)" @change="onPick">
        <option :value="SOUND_OFF">{{ $t('settings.sounds.off') }}</option>
        <option v-for="s in SOUNDS" :key="s" :value="s">{{ $t(`settings.sounds.${s}`) }}</option>
        <option :value="SOUND_CUSTOM">{{ $t('settings.sounds.custom') }}</option>
      </select>
    </SettingRow>

    <CustomSoundFiles
      v-if="choice === SOUND_CUSTOM"
      :id="id"
      :files="files"
      :issues="issues"
      :busy="busy"
      @choose="fileInput?.click()"
      @play="(fileId) => previewCustomSound(event, fileId)"
      @remove="remove"
    />
    <!-- always there: picking "own sounds" opens it before the list above renders -->
    <input
      ref="fileInput"
      type="file"
      accept="audio/*"
      multiple
      hidden
      :data-test="`${id}-input`"
      @change="onFiles"
    />
  </div>
</template>

<style scoped>
.preview {
  display: inline-flex;
  align-items: center;
}
</style>
