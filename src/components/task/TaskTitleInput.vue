<script setup lang="ts">
import { ref, watch } from 'vue'

// The new-task dialog's title: a textarea that grows with its text, and behind
// it a mirror that draws `ghost` (the linked issue's title, offered as a
// completion) exactly where the typed text ends. Keys go to the dialog, which
// decides what Tab, Enter and Escape do.
const title = defineModel<string>({ required: true })
const props = defineProps<{ ghost: string }>()
const emit = defineEmits<{ keydown: [event: KeyboardEvent] }>()

const el = ref<HTMLTextAreaElement | null>(null)
const mirror = ref<HTMLDivElement | null>(null)
// As tall as the typed text, or as the completion when that runs longer: the
// mirror only covers the textarea's box, so a long issue title was cut off.
function autosize() {
  if (!el.value) return
  el.value.style.height = 'auto'
  const height = Math.max(el.value.scrollHeight, mirror.value?.scrollHeight ?? 0)
  el.value.style.height = `${height}px`
}
// the completion comes and goes without an input event: once the lookup
// answers, and when Tab takes it
watch(() => [title.value, props.ghost], autosize, { flush: 'post' })
function focus() {
  el.value?.focus()
}
defineExpose({ focus, autosize })
</script>

<template>
  <!-- The ghost sits in a mirror behind the textarea: the typed text drawn
       invisibly so the completion lands exactly where the caret stopped. -->
  <div class="title-field">
    <div
      v-if="ghost"
      ref="mirror"
      class="title-ghost"
      aria-hidden="true"
      data-test="task-title-ghost"
    >
      <span class="ghost-typed">{{ title }}</span
      ><span class="ghost-hint">{{ ghost }}</span>
    </div>
    <textarea
      ref="el"
      v-model="title"
      class="title-input"
      data-test="task-title-input"
      rows="1"
      :placeholder="$t('task.namePlaceholder')"
      @input="autosize"
      @keydown="emit('keydown', $event)"
    />
  </div>
</template>

<style scoped>
.title-field {
  position: relative;
}
.title-input {
  width: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  resize: none;
  overflow: hidden;
  font: inherit;
  font-size: 1.1rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text);
}
.title-input::placeholder {
  color: var(--text-muted);
  font-weight: 500;
}
/* The mirror: same box, font and wrapping as the textarea, laid underneath it.
   The typed part is invisible — it only pushes the hint to where the text
   ends — and the hint is the muted colour a placeholder has. */
.title-ghost {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  font: inherit;
  font-size: 1.1rem;
  font-weight: 600;
  line-height: 1.35;
}
.ghost-typed {
  visibility: hidden;
}
.ghost-hint {
  color: var(--text-muted);
  font-weight: 500;
}
</style>
