<script setup lang="ts">
import { computed } from 'vue'
import { Play } from '@lucide/vue'
import {
  MAX_CUSTOM_SOUND_BYTES,
  MAX_CUSTOM_SOUND_SECONDS,
  MAX_CUSTOM_SOUNDS,
} from '@/sound/customSound'
import type { CustomSoundEntry, CustomSoundFileIssue } from '@/composables/useCustomSound'

// The own files of one moment: each to play or remove, and a button to add more.
const props = defineProps<{
  /** The row's id; the data-test names start with it. */
  id: string
  files: readonly CustomSoundEntry[]
  issues: readonly CustomSoundFileIssue[]
  busy: boolean
}>()
const emit = defineEmits<{
  choose: []
  play: [id: string]
  remove: [id: string]
}>()

const limits = {
  mb: MAX_CUSTOM_SOUND_BYTES / 1_000_000,
  seconds: MAX_CUSTOM_SOUND_SECONDS,
  max: MAX_CUSTOM_SOUNDS,
}
const full = computed(() => props.files.length >= MAX_CUSTOM_SOUNDS)
</script>

<template>
  <div class="custom" :data-test="`${id}-custom`">
    <p v-if="!files.length" class="file none" :data-test="`${id}-none`">
      {{ $t('settings.customSound.none') }}
    </p>
    <ul v-else class="files">
      <li v-for="f in files" :key="f.id" :data-test="`${id}-file`">
        <button
          class="ghost play"
          :data-test="`${id}-play`"
          :title="$t('settings.customSound.play', { name: f.name })"
          :aria-label="$t('settings.customSound.play', { name: f.name })"
          @click="emit('play', f.id)"
        >
          <Play :size="14" />
        </button>
        <span class="file" :data-test="`${id}-name`">{{ f.name }}</span>
        <button
          class="ghost"
          :data-test="`${id}-remove`"
          :aria-label="$t('settings.customSound.removeNamed', { name: f.name })"
          @click="emit('remove', f.id)"
        >
          {{ $t('settings.customSound.remove') }}
        </button>
      </li>
    </ul>
    <button :data-test="`${id}-choose`" :disabled="busy || full" @click="emit('choose')">
      {{ $t(files.length ? 'settings.customSound.add' : 'settings.customSound.choose') }}
    </button>
    <p v-for="(i, n) in issues" :key="n" class="error" role="alert" :data-test="`${id}-issue`">
      {{
        $t('settings.customSound.fileIssue', {
          name: i.name,
          problem: $t(`settings.customSound.${i.issue}`, limits),
        })
      }}
    </p>
    <p class="muted hint">{{ $t('settings.customSound.hint', limits) }}</p>
  </div>
</template>

<style scoped>
.custom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  max-width: 620px;
  padding: 0 var(--space-3) var(--space-2);
}
.files {
  flex-basis: 100%;
  /* a long file name shortens instead of widening the page */
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}
.files li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}
.play {
  display: inline-flex;
  align-items: center;
}
.file {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.none {
  margin: 0;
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
