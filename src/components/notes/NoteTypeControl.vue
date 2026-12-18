<script setup lang="ts">
import { useId } from 'vue'
import { Lock, StickyNote } from '@lucide/vue'
import { NOTE_TYPES, type NoteType } from '@/domain/notes'

// The kind of note being made: one labelled radio per type, shown as the task
// type control is. `encryptedDisabled`: this connection cannot encrypt, so
// that choice is off and says why. `subtle`: the small form a dialog's footer
// shows, as the task type control's.
defineProps<{ name: string; label?: string; encryptedDisabled?: boolean; subtle?: boolean }>()
const type = defineModel<NoteType>({ required: true })
const ICONS = { normal: StickyNote, encrypted: Lock } as const satisfies Record<NoteType, unknown>
const reasonId = useId()
</script>

<template>
  <div class="control">
    <fieldset class="types" :class="{ subtle }" data-test="note-type">
      <legend class="sr-only">{{ label ?? $t('notes.typeLabel') }}</legend>
      <label
        v-for="t in NOTE_TYPES"
        :key="t"
        class="type"
        :class="{ active: t === type, off: t === 'encrypted' && encryptedDisabled }"
        :data-test="`note-type-${t}`"
      >
        <input
          v-model="type"
          type="radio"
          :name="name"
          :value="t"
          autocomplete="off"
          :disabled="t === 'encrypted' && encryptedDisabled"
          :aria-describedby="t === 'encrypted' && encryptedDisabled ? reasonId : undefined"
        />
        <component :is="ICONS[t]" class="icon" :size="subtle ? 12 : 14" aria-hidden="true" />
        {{ $t(`notes.type.${t}`) }}
      </label>
    </fieldset>
    <p v-if="encryptedDisabled" :id="reasonId" class="reason" data-test="note-type-reason">
      {{ $t('notes.noEncryption') }}
    </p>
  </div>
</template>

<style scoped>
.control {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  align-items: flex-start;
}
.types {
  display: inline-flex;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: var(--space-1);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.type {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: var(--space-1) var(--space-3);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 0.82rem;
  cursor: pointer;
}
.icon {
  flex: none;
}
.type:hover {
  color: var(--text);
}
.type.active {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text);
}
.type.off {
  cursor: not-allowed;
  opacity: 0.6;
}
.subtle {
  gap: 2px;
  padding: 0;
  background: none;
  border: none;
}
.subtle .type {
  padding: 2px var(--space-2);
  font-size: 0.72rem;
}
.subtle .type.active {
  background: var(--bg);
  border-color: transparent;
}
.type:has(input:focus-visible) {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
.reason {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
/* the radio itself is invisible; the label is the control */
.type input,
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
  opacity: 0;
}
</style>
