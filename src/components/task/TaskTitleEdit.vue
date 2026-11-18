<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { autoGrow, isCommitEnter, vFocusEnd } from '@/utils/textarea'
import BaseButton from '@/components/ui/BaseButton.vue'

// A task's name, renamed by clicking it: plain text until clicked, then an
// auto-growing field. Enter or leaving saves; Shift+Enter breaks the line;
// Escape and an empty name keep the old one. Font and size come from the
// owner, so the details card and the task page's player can each set theirs.
const props = withDefaults(defineProps<{ task: Task; testId?: string }>(), {
  testId: 'drawer-title',
})

const tasks = useTasksStore()
const editing = ref(false)
const draft = ref(props.task.title)

watch(
  () => props.task.id,
  () => {
    draft.value = props.task.title
    editing.value = false
  },
)

function begin() {
  draft.value = props.task.title
  editing.value = true
}

function onKeydown(e: KeyboardEvent) {
  if (!isCommitEnter(e)) return
  e.preventDefault()
  void save()
}

async function save() {
  if (!editing.value) return
  editing.value = false
  const next = draft.value.trim()
  if (!next || next === props.task.title) return // empty/unchanged → discard the edit
  await tasks.update({ ...props.task, title: next }, props.task)
}
</script>

<template>
  <div class="title-line">
    <textarea
      v-if="editing"
      v-model="draft"
      v-focus-end
      rows="1"
      class="title-input"
      :data-test="testId"
      :aria-label="$t('taskInfo.title')"
      @input="autoGrow($event.target as HTMLTextAreaElement)"
      @blur="save"
      @keydown="onKeydown"
      @keydown.escape.stop.prevent="editing = false"
    ></textarea>
    <BaseButton
      v-else
      variant="plain"
      class="title-text"
      :data-test="testId"
      :title="$t('tasks.clickToRename')"
      @click="begin"
    >
      {{ task.title }}
    </BaseButton>
  </div>
</template>

<style scoped>
.title-line {
  min-width: 0;
}
/* text and field share one box model, so clicking to edit shifts nothing */
.title-text,
.title-input {
  display: block;
  width: 100%;
  font: inherit;
  line-height: 1.35;
  color: var(--text);
  padding: var(--title-pad, var(--space-2));
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  overflow-wrap: anywhere;
}
.title-text {
  /* a button that reads as plain text: Enter or Space on it renames */
  margin: 0;
  min-height: 24px; /* the smallest target a finger or pointer is owed */
  background: transparent;
  text-align: left;
  font-weight: inherit;
  cursor: text;
  white-space: pre-wrap; /* a title's own line breaks are shown as such */
}
.title-text:hover {
  background: var(--surface-hover);
}
.title-input {
  border-color: var(--primary);
  background: var(--surface);
  resize: none;
  overflow: hidden;
}
.title-input:focus {
  outline: none;
}
</style>
