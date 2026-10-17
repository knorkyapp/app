<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { parseIssueInput, type TypedIssueReference } from '@/integrations/issues/issueReference'
import { SOURCE_NAME, type IssueSource } from '@/integrations/issues/types'

/**
 * "Link" for a task whose title names no issue: a chip until it is taken,
 * then a field for the issue's ID or link. The ID's shape says which tracker
 * it belongs to, so there is no picker for that. The chip shows the logos of
 * the trackers it can still link to, as short as a tag; the full sentence is
 * its accessible name.
 */
const props = defineProps<{ busy: boolean; sources: IssueSource[] }>()
const emit = defineEmits<{ submit: [reference: TypedIssueReference]; invalid: []; cancel: [] }>()

const { t } = useI18n()

const startLabel = computed(() =>
  props.sources.length === 1
    ? t('taskInfo.linkIssueOne', { name: SOURCE_NAME[props.sources[0]] })
    : t('taskInfo.linkIssue'),
)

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
    class="connect"
    data-test="issue-link-start"
    :aria-label="startLabel"
    :title="startLabel"
    @click="start"
  >
    <component :is="SOURCE_LOGOS[s]" v-for="s in sources" :key="s" />
    <span>{{ $t('taskInfo.linkIssueShort') }}</span>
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
/* The shape of "Add tag" (TagPicker's .add-chip), which it sits beside: a
   dashed pill, an offer rather than something the task already has. */
.connect {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  line-height: 1.5;
  cursor: pointer;
}
.connect:hover {
  border-color: var(--text-muted);
  color: var(--text);
  background: transparent;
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
