<script setup lang="ts">
import { computed, ref } from 'vue'
import { Play } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { SOUNDS, SOUND_CUSTOM, SOUND_OFF, type SoundEvent } from '@/sound/catalog'
import { MAX_CUSTOM_SOUND_BYTES, MAX_CUSTOM_SOUND_SECONDS } from '@/sound/customSound'
import { previewCustomSound, previewSound } from '@/sound/soundEffects'
import { useCustomSound } from '@/composables/useCustomSound'
import SettingRow from './SettingRow.vue'

const props = defineProps<{
  event: SoundEvent
  /** Must match a SettingEntry id in src/settings/entries.ts. */
  id: string
  labelKey: string
  descKey: string
}>()

const settings = useSettingsStore()
const key = computed(() => (props.event === 'start' ? 'startSound' : 'doneSound'))
const choice = computed({
  get: () => settings[key.value],
  set: (v) => (settings[key.value] = v),
})
const custom = useCustomSound(props.event)
const fileInput = ref<HTMLInputElement | null>(null)
const limits = {
  mb: MAX_CUSTOM_SOUND_BYTES / 1_000_000,
  seconds: MAX_CUSTOM_SOUND_SECONDS,
}

const canPreview = computed(
  () => choice.value !== SOUND_OFF && (choice.value !== SOUND_CUSTOM || !!custom.name.value),
)

function preview() {
  if (choice.value === SOUND_CUSTOM) void previewCustomSound(props.event)
  else if (choice.value !== SOUND_OFF) previewSound(choice.value)
}

// Picking a sound plays it, so the choice is judged by ear. Picking "own
// sound" with no file yet goes straight to choosing one.
function onPick() {
  if (choice.value === SOUND_CUSTOM && !custom.name.value) fileInput.value?.click()
  else preview()
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // the same file again must fire change again
  if (file && (await custom.choose(file))) void previewCustomSound(props.event)
}

async function remove() {
  await custom.remove()
  if (!custom.issue.value) choice.value = SOUND_OFF
}
</script>

<template>
  <div class="sound-setting">
    <!-- a div, not a label: the row holds a button besides the select -->
    <SettingRow :id="id" :label-key="labelKey" :desc-key="descKey" as="div">
      <button
        class="ghost preview"
        :data-test="`${id}-preview`"
        :title="$t('settings.soundPreview')"
        :aria-label="$t('settings.soundPreview')"
        :disabled="!canPreview"
        @click="preview"
      >
        <Play :size="15" />
      </button>
      <select v-model="choice" :data-test="id" :aria-label="$t(labelKey)" @change="onPick">
        <option :value="SOUND_OFF">{{ $t('settings.sounds.off') }}</option>
        <option v-for="s in SOUNDS" :key="s" :value="s">{{ $t(`settings.sounds.${s}`) }}</option>
        <option :value="SOUND_CUSTOM">{{ $t('settings.sounds.custom') }}</option>
      </select>
    </SettingRow>

    <div v-if="choice === SOUND_CUSTOM" class="custom" :data-test="`${id}-custom`">
      <span class="file" :data-test="`${id}-file`">
        {{ custom.name.value ?? $t('settings.customSound.none') }}
      </span>
      <button :data-test="`${id}-choose`" :disabled="custom.busy.value" @click="fileInput?.click()">
        {{ $t(custom.name.value ? 'settings.customSound.replace' : 'settings.customSound.choose') }}
      </button>
      <button v-if="custom.name.value" class="ghost" :data-test="`${id}-remove`" @click="remove">
        {{ $t('settings.customSound.remove') }}
      </button>
      <p v-if="custom.issue.value" class="error" role="alert" :data-test="`${id}-issue`">
        {{ $t(`settings.customSound.${custom.issue.value}`, limits) }}
      </p>
      <p class="muted hint">{{ $t('settings.customSound.hint', limits) }}</p>
    </div>
    <!-- always there: picking "own sound" opens it before the block above renders -->
    <input
      ref="fileInput"
      type="file"
      accept="audio/*"
      hidden
      :data-test="`${id}-input`"
      @change="onFile"
    />
  </div>
</template>

<style scoped>
.preview {
  display: inline-flex;
  align-items: center;
}
.custom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  max-width: 620px;
  padding: 0 var(--space-3) var(--space-2);
}
.file {
  flex: 1 1 12rem;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.error,
.hint {
  flex-basis: 100%;
  margin: 0;
  font-size: 0.82rem;
}
.error {
  color: var(--danger);
}
</style>
