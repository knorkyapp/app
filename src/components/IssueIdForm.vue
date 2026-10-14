<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { Link2, X } from '@lucide/vue'
import { parseIssueInput, type TypedIssueReference } from '@/integrations/issues/issueReference'

/**
 * "Link to an issue" for a task whose title names none: a chip until it is
 * taken, then a field for the issue's ID or link. The ID's shape says which
 * tracker it belongs to, so there is no picker for that.
 */
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ submit: [reference: TypedIssueReference]; invalid: []; cancel: [] }>()

const open = ref(false)
const text = ref('')
const input = ref<HTMLInputElement | null>(null)

async function start(): Promise<void> {
  open.value = true
  await nextTick()
  input.value?.focus()
}

function close(): void {
  open.value = false
  text.value = ''
  emit('cancel')
}

function submit(): void {
  if (!text.value.trim()) return
  const reference = parseIssueInput(text.value)
  if (reference) emit('submit', reference)
  else emit('invalid')
}
</script>

<template>
  <button
    v-if="!open"
    type="button"
    class="chip connect"
    data-test="issue-link-start"
    @click="start"
  >
    <Link2 :size="13" />
    <span>{{ $t('taskInfo.linkIssue') }}</span>
  </button>
  <form v-else class="issue-id-form" data-test="issue-link-form" @submit.prevent="submit">
    <input
      ref="input"
      v-model="text"
      class="issue-id-input"
      data-test="issue-link-input"
      :aria-label="$t('taskInfo.linkIssueLabel')"
      :placeholder="$t('taskInfo.linkIssuePlaceholder')"
      :disabled="busy"
      @keydown.esc.prevent="close"
    />
    <button type="submit" class="link-submit" data-test="issue-link-submit" :disabled="busy">
      {{ $t('taskInfo.linkIssueSubmit') }}
    </button>
    <button
      type="button"
      class="link-cancel"
      data-test="issue-link-cancel"
      :aria-label="$t('common.cancel')"
      :title="$t('common.cancel')"
      @click="close"
    >
      <X :size="14" />
    </button>
  </form>
</template>

<style scoped>
.connect {
  background: transparent;
  font-weight: 500;
  cursor: pointer;
}
.connect:hover {
  color: var(--text);
  background: var(--surface-hover);
  filter: none;
}
.issue-id-form {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
}
.issue-id-input {
  flex: 1 1 auto;
  min-width: 0;
}
.link-submit {
  flex: none;
}
.link-cancel {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: var(--space-1);
  background: transparent;
  color: var(--text-muted);
}
.link-cancel:hover {
  color: var(--text);
  background: var(--surface-hover);
  filter: none;
}
</style>
