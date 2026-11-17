<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { useKeymapStore } from '@/stores/keymap'
import { useUiStore } from '@/stores/ui'
import { formatBindingText } from '@/keymap/format'
import { bindingsForCommand } from '@/keymap/resolve'
import { formatStroke, isMacPlatform, strokeFromEvent, type Stroke } from '@/keymap/stroke'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{ commands: { id: string; labelKey: string }[] }>()

const keymap = useKeymapStore()
const ui = useUiStore()
const { t } = useI18n()
const isMac = isMacPlatform()
const desktop = isTauri()

const recordingId = ref<string | null>(null)
const captured = ref<Stroke[]>([])
const recorder = ref<HTMLElement | null>(null)
// a save can reject (e.g. the file is read-only); surfaced here since nothing
// else in the store→component chain has anywhere to put that failure
const saveError = ref<string | null>(null)

const rows = computed(() =>
  props.commands.map((command) => {
    const bound = bindingsForCommand(
      { bindings: keymap.bindings, conflicts: keymap.conflicts },
      command.id,
    )
    const binding = bound[bound.length - 1] ?? null
    return {
      id: command.id,
      labelKey: command.labelKey,
      keys: binding?.keys ?? null,
      source: binding?.source ?? null,
      global: binding?.global === true,
      conflict:
        binding !== null &&
        keymap.conflicts.some((c) => c.keys === binding.keys && c.when === binding.when),
      globalError: keymap.globalErrors.find((e) => e.keys === binding?.keys) ?? null,
    }
  }),
)

const capturedText = computed(() => captured.value.map(formatStroke).join(' '))

// while recording, the dispatcher must not steal the very key being captured
// (see useKeymap.ts's `suspended` wiring); every exit path below clears it.
async function startRecording(id: string) {
  recordingId.value = id
  captured.value = []
  ui.setRecordingKeys(true)
  await nextTick()
  recorder.value?.focus()
}

function stopRecording() {
  recordingId.value = null
  captured.value = []
  ui.setRecordingKeys(false)
}

// safety net: don't leave the dispatcher suspended if the editor unmounts
// mid-recording (e.g. an in-flight navigation)
onUnmounted(() => {
  if (recordingId.value !== null) ui.setRecordingKeys(false)
})

async function onRecorderKeydown(e: KeyboardEvent) {
  e.preventDefault()
  e.stopPropagation()
  if (e.key === 'Escape') {
    stopRecording()
    return
  }
  if (e.key === 'Enter' && captured.value.length > 0) {
    const id = recordingId.value
    const keys = capturedText.value
    stopRecording()
    if (id) await guardedSave(() => keymap.setBinding(id, keys))
    return
  }
  const stroke = strokeFromEvent(e, isMac)
  if (stroke) captured.value = [...captured.value, stroke]
}

/** Run a store write, clearing any prior error first and surfacing a new one on rejection. */
async function guardedSave(action: () => Promise<void>) {
  saveError.value = null
  try {
    await action()
  } catch {
    saveError.value = 'keymap.saveFailed'
  }
}

async function clear(id: string) {
  await guardedSave(() => keymap.clearBinding(id))
}

async function resetAll() {
  await guardedSave(() => keymap.resetAll())
}

async function openFile() {
  if (!desktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('open_keymap_file').catch(() => {})
}

function label(keys: string | null): string {
  return keys ? formatBindingText(keys, isMac) : t('keymap.unbound')
}
</script>

<template>
  <section class="keymap stack">
    <h2>{{ $t('keymap.title') }}</h2>

    <p v-if="saveError" class="problems" data-test="keymap-save-error">
      {{ $t(saveError) }}
    </p>

    <template v-if="keymap.problems.length">
      <strong class="problems-heading">{{ $t('keymap.problems') }}</strong>
      <ul class="problems" data-test="keymap-problems">
        <li v-for="p in keymap.problems" :key="`${p.index}-${p.message}`">
          {{ $t('keymap.problemAt', { index: p.index, message: p.message }) }}
        </li>
      </ul>
    </template>

    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- the recorder is the keyboard path: it takes the next key chord -->
    <div
      v-if="recordingId"
      ref="recorder"
      class="recorder"
      tabindex="0"
      data-test="keymap-recorder"
      @keydown="onRecorderKeydown"
      @blur="stopRecording"
    >
      <span>{{ capturedText || $t('keymap.recording') }}</span>
    </div>

    <table class="rows">
      <thead>
        <tr>
          <th>{{ $t('keymap.command') }}</th>
          <th>{{ $t('keymap.binding') }}</th>
          <th>{{ $t('keymap.source') }}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id" :data-test="`keymap-row-${row.id}`">
          <td class="cmd">{{ $t(row.labelKey) }}</td>
          <td class="keys">
            <span :data-test="`keymap-keys-${row.id}`">{{ label(row.keys) }}</span>
            <span
              v-if="row.conflict"
              class="warn"
              :title="$t('keymap.conflict')"
              :data-test="`keymap-conflict-${row.id}`"
              >⚠</span
            >
            <span
              v-if="row.globalError"
              class="warn"
              :title="$t('keymap.globalFailed')"
              :data-test="`keymap-global-error-${row.id}`"
              >⚠</span
            >
            <span
              v-if="row.global"
              class="badge-global"
              :title="$t('keymap.global')"
              :data-test="`keymap-global-${row.id}`"
              >⏺</span
            >
          </td>
          <td class="muted src">
            {{ row.source ? $t(`keymap.source${row.source === 'user' ? 'User' : 'Default'}`) : '' }}
          </td>
          <td class="actions">
            <BaseButton :data-test="`keymap-record-${row.id}`" @click="startRecording(row.id)">
              {{ $t('keymap.record') }}
            </BaseButton>
            <BaseButton :data-test="`keymap-clear-${row.id}`" @click="clear(row.id)">
              {{ $t('keymap.clear') }}
            </BaseButton>
          </td>
        </tr>
      </tbody>
    </table>

    <div class="foot">
      <BaseButton variant="primary" data-test="keymap-reset" @click="resetAll">{{
        $t('keymap.reset')
      }}</BaseButton>
      <BaseButton v-if="desktop" variant="primary" data-test="keymap-open-file" @click="openFile">
        {{ $t('keymap.openFile') }}
      </BaseButton>
    </div>
  </section>
</template>

<style scoped>
.rows {
  width: 100%;
  border-collapse: collapse;
}
.rows th {
  text-align: left;
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  padding-bottom: var(--space-2);
}
.rows td {
  padding: var(--space-1) 0;
  border-top: 1px solid var(--border);
}
.actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
}
.warn {
  margin-left: var(--space-1);
  color: var(--danger);
  cursor: help;
}
.badge-global {
  margin-left: var(--space-1);
  color: var(--primary);
  cursor: help;
  font-size: 0.6rem;
}
.problems-heading {
  display: block;
  font-size: 0.85rem;
  color: var(--danger);
}
.problems {
  margin: 0;
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--danger);
  border-radius: var(--radius);
  color: var(--danger);
  font-size: 0.85rem;
}
.recorder {
  padding: var(--space-2) var(--space-4);
  border: 1px dashed var(--primary);
  border-radius: var(--radius);
  color: var(--primary);
}
.foot {
  display: flex;
  gap: var(--space-2);
}

/* Phone (PHONE_MAX_WIDTH): four columns ran the buttons off the screen. Each
   shortcut becomes two lines: the command and its keys, then where the keys
   come from and the buttons. The column heads stay for screen readers only. */
@media (max-width: 640px) {
  .rows thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .rows tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'cmd keys'
      'src actions';
    align-items: center;
    gap: var(--space-1) var(--space-3);
    padding: var(--space-2) 0;
    border-top: 1px solid var(--border);
  }
  .rows td {
    padding: 0;
    border-top: none;
  }
  .cmd {
    grid-area: cmd;
    font-weight: 600;
  }
  .keys {
    grid-area: keys;
    font-variant-numeric: tabular-nums;
  }
  .src {
    grid-area: src;
    font-size: 0.8rem;
  }
  .actions {
    grid-area: actions;
  }
  .actions button {
    min-height: 44px;
  }
}
</style>
