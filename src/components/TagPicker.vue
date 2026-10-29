<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Plus, X } from '@lucide/vue'
import { useTagsStore } from '@/stores/tags'
import TagCreateForm from '@/components/TagCreateForm.vue'

// Controlled: this component never fetches on its own and never mutates the
// prop it is given. It only reads whatever `tagsStore.allItems` already holds
// (the host page is responsible for having loaded it) and always emits a
// fresh array — see TaskDetails.vue for the load + write wiring.
const props = defineProps<{
  modelValue: string[]
  workspaceId: string
}>()
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()

const tags = useTagsStore()

const workspaceTags = computed(() =>
  tags.allItems.filter((tag) => tag.workspaceId === props.workspaceId),
)

// What the task has, in the order it was given them. Only these sit in the row:
// shown beside them, the tags it could have looked like ones it has. An
// archived tag stays here while it's on the task — hiding it would mean the
// next save silently strips it (`tagIds` is replaced wholesale).
const selectedTags = computed(() =>
  props.modelValue.flatMap((id) => workspaceTags.value.find((tag) => tag.id === id) ?? []),
)

// What could still be added: the workspace's live tags the task doesn't have.
// They only show once "Add tag" is open.
const availableTags = computed(() =>
  workspaceTags.value.filter((tag) => !tag.archived && !props.modelValue.includes(tag.id)),
)

const picking = ref(false)
const creating = ref(false)

function onKey(e: KeyboardEvent) {
  // with the new-tag form open, Escape is the form's: it closes the form and
  // keeps the tray, and with it whatever else was there to pick
  if (e.key === 'Escape' && !creating.value) {
    e.stopPropagation()
    closePicker()
  }
}
function openPicker() {
  picking.value = true
  document.addEventListener('keydown', onKey, true)
}
function closePicker() {
  picking.value = false
  creating.value = false
  document.removeEventListener('keydown', onKey, true)
}
onBeforeUnmount(closePicker)

function add(id: string) {
  emit('update:modelValue', [...props.modelValue, id])
}
function remove(id: string) {
  emit(
    'update:modelValue',
    props.modelValue.filter((existing) => existing !== id),
  )
}
function onCreated(id: string) {
  add(id)
  creating.value = false
}
</script>

<template>
  <div class="tag-picker">
    <div class="chips">
      <span
        v-for="tag in selectedTags"
        :key="tag.id"
        class="tag-chip selected"
        :class="{ archived: tag.archived }"
        :style="{ '--c': tag.color }"
        :data-test="`tag-chip-${tag.id}`"
      >
        <span class="dot" />
        {{ tag.name }}
        <button
          type="button"
          class="remove"
          :data-test="`tag-remove-${tag.id}`"
          :aria-label="$t('tags.remove', { name: tag.name })"
          :title="$t('tags.remove', { name: tag.name })"
          @click="remove(tag.id)"
        >
          <X :size="12" />
        </button>
      </span>
      <button
        v-if="workspaceId"
        type="button"
        class="tag-chip add-chip"
        :class="{ open: picking }"
        data-test="tag-add-open"
        :aria-expanded="picking"
        @click="picking ? closePicker() : openPicker()"
      >
        <Plus :size="13" />
        {{ $t('tags.add') }}
      </button>
    </div>

    <div v-if="picking" class="tag-options" data-test="tag-options">
      <button
        v-for="tag in availableTags"
        :key="tag.id"
        type="button"
        class="tag-chip option"
        :style="{ '--c': tag.color }"
        :data-test="`tag-option-${tag.id}`"
        @click="add(tag.id)"
      >
        <span class="dot" />
        {{ tag.name }}
      </button>
      <p v-if="!workspaceTags.length && !creating" class="muted empty" data-test="tag-picker-empty">
        {{ $t('tags.empty') }}
      </p>
      <button
        v-if="!creating"
        type="button"
        class="tag-chip add-chip"
        data-test="tag-create-open"
        @click="creating = true"
      >
        <Plus :size="13" />
        {{ $t('tags.new') }}
      </button>
      <TagCreateForm
        v-else
        :workspace-id="workspaceId"
        @created="onCreated"
        @cancel="creating = false"
      />
    </div>
  </div>
</template>

<style scoped>
.tag-picker {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.chips,
.tag-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
/* The offered tags, set apart from the ones the task has: a tray under the
   row, so nothing in it reads as already given */
.tag-options {
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-hover);
}
.tag-options > .tag-create {
  flex: 1 1 100%;
}
.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  line-height: 1.5;
}
button.tag-chip {
  cursor: pointer;
  transition:
    background 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}
.option:hover {
  filter: none;
  border-color: color-mix(in srgb, var(--c) 45%, var(--border));
  color: var(--text);
}
/* on the task: a wash of the tag's colour with no outline, as the chip looks
   on a task card; the border stays transparent so the pill keeps its size */
.tag-chip.selected {
  padding-right: var(--space-1);
  background: color-mix(in srgb, var(--c) 22%, var(--surface));
  border-color: transparent;
  color: color-mix(in srgb, var(--c) 72%, var(--text));
  font-weight: 600;
}
/* an archived tag that is only shown because it's on this task — same shape,
   dashed so it reads as "kept" rather than "offered" */
.tag-chip.selected.archived {
  border-color: color-mix(in srgb, var(--c) 45%, var(--border));
  border-style: dashed;
}
.remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
}
.remove:hover {
  filter: none;
  opacity: 1;
  background: color-mix(in srgb, var(--c) 30%, transparent);
}
/* the way in, not a tag: no colour of its own, dashed like an outline waiting
   to be filled */
.add-chip {
  border-style: dashed;
}
.add-chip:hover,
.add-chip.open {
  filter: none;
  border-color: var(--text-muted);
  color: var(--text);
}
.dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--c);
}
.empty {
  margin: 0;
  font-size: 0.85rem;
}
</style>
