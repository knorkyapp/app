<script setup lang="ts">
import { nextTick, onMounted, useTemplateRef } from 'vue'

// The name of a client or project being made, in the place of its box
// (PlacePicker). Enter makes it, Escape or leaving it empty gives up.
defineProps<{ name: string; label: string }>()
const text = defineModel<string>({ required: true })
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const input = useTemplateRef<HTMLInputElement>('input')
// whenever it appears: a place stored late brings the field late
onMounted(async () => {
  await nextTick()
  input.value?.focus()
})

// the Enter that accepts a word of an input method is not the one that makes it
function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  emit('confirm')
}
</script>

<template>
  <input
    ref="input"
    v-model="text"
    class="name-field"
    :name="`${name}-new-name`"
    autocomplete="off"
    :data-test="`${name}-new-name`"
    :placeholder="$t('task.newNamePlaceholder')"
    :aria-label="label"
    @keydown.enter="onEnter"
    @keydown.escape.stop.prevent="emit('cancel')"
    @blur="text.trim() === '' && emit('cancel')"
  />
</template>

<style scoped>
.name-field {
  width: 120px;
  max-width: 100%;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--primary);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  outline: none;
  box-shadow: 0 0 0 3px var(--primary-soft);
}
@media (max-width: 640px) {
  .name-field {
    font-size: 16px; /* under 16px, iOS zooms the page into the field */
  }
}
</style>
