<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Plus } from '@lucide/vue'
import { useTagsStore } from '@/stores/tags'
import { TAG_COLOR_PRESETS } from '@/utils/colors'

// Controlled: this component never fetches on its own and never mutates the
// prop it is given. It only reads whatever `tagsStore.allItems` already holds
// (the host page is responsible for having loaded it) and always emits a
// fresh array — see TaskDetails.vue for the load + write wiring.
const props = defineProps<{
  modelValue: string[]
  workspaceId: string
}>()
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()

const { t } = useI18n()
const tags = useTagsStore()

// Archived tags drop out of the offered choices — except one already on this
// task. Hiding it unconditionally would mean the next save silently strips it
// (the task's `tagIds` is replaced wholesale), which is data loss the user
// never asked for.
const visibleTags = computed(() =>
  tags.allItems.filter(
    (tag) =>
      tag.workspaceId === props.workspaceId && (!tag.archived || props.modelValue.includes(tag.id)),
  ),
)

function toggle(id: string) {
  const next = props.modelValue.includes(id)
    ? props.modelValue.filter((existing) => existing !== id)
    : [...props.modelValue, id]
  emit('update:modelValue', next)
}

// ---- inline create ----------------------------------------------------
// Settings owns the tag list, but a tag is almost always wanted while looking
// at the task that needs it, and walking to settings and back loses the task.
// So the picker can also make one: it writes through the tags store (the same
// path the settings page uses, which reloads both lists) and then selects the
// new tag straight away, which is the only reason you'd have made it here.
// Creating needs a workspace to put the tag in, so with no workspace resolved
// the picker stays read-only rather than offering a button that cannot work.

const creating = ref(false)
const newName = ref('')
const newColor = ref<string>(TAG_COLOR_PRESETS[0])
const createError = ref('')
const saving = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

function beginCreate() {
  newName.value = ''
  newColor.value = TAG_COLOR_PRESETS[0]
  createError.value = ''
  creating.value = true
  void nextTick(() => nameInput.value?.focus())
}

function cancelCreate() {
  creating.value = false
  createError.value = ''
}

async function submitCreate() {
  if (saving.value) return
  const name = newName.value.trim()
  if (!name) {
    createError.value = t('tags.nameRequired')
    return
  }
  // Same check the settings page makes, and against the same list: archived
  // tags count, otherwise "create" would quietly make a second Urgent that
  // only differs by the one you can't see.
  const duplicate = tags.allItems.some(
    (tag) =>
      tag.workspaceId === props.workspaceId && tag.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (duplicate) {
    createError.value = t('tags.duplicate', { name })
    return
  }
  saving.value = true
  try {
    const created = await tags.create({
      workspaceId: props.workspaceId,
      name,
      color: newColor.value,
    })
    emit('update:modelValue', [...props.modelValue, created.id])
    creating.value = false
    createError.value = ''
  } catch (e) {
    createError.value = t('tags.createFailed', { error: (e as Error).message })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="tag-picker">
    <div class="chips">
      <button
        v-for="tag in visibleTags"
        :key="tag.id"
        type="button"
        class="tag-chip"
        :class="{ selected: modelValue.includes(tag.id), archived: tag.archived }"
        :style="{ '--c': tag.color }"
        :data-test="`tag-option-${tag.id}`"
        :aria-pressed="modelValue.includes(tag.id)"
        @click="toggle(tag.id)"
      >
        <span class="dot" />
        {{ tag.name }}
      </button>
      <p v-if="!visibleTags.length && !creating" class="muted empty" data-test="tag-picker-empty">
        {{ $t('tags.empty') }}
      </p>
      <button
        v-if="workspaceId && !creating"
        type="button"
        class="tag-chip add-chip"
        data-test="tag-create-open"
        @click="beginCreate"
      >
        <Plus :size="13" />
        {{ $t('tags.add') }}
      </button>
    </div>

    <div v-if="creating" class="create-row" data-test="tag-create-row">
      <div class="swatches">
        <button
          v-for="c in TAG_COLOR_PRESETS"
          :key="c"
          type="button"
          class="swatch-btn"
          :class="{ sel: newColor === c }"
          :style="{ background: c }"
          :data-test="`tag-create-color-${c}`"
          :aria-label="$t('tags.colorLabel', { color: c })"
          :aria-pressed="newColor === c"
          @click="newColor = c"
        >
          <Check v-if="newColor === c" :size="13" :stroke-width="3" class="swatch-check" />
        </button>
      </div>
      <input
        ref="nameInput"
        v-model="newName"
        type="text"
        class="name-input"
        data-test="tag-create-name"
        :aria-label="$t('tags.namePlaceholder')"
        :placeholder="$t('tags.namePlaceholder')"
        @keyup.enter="submitCreate"
        @keyup.escape="cancelCreate"
      />
      <button type="button" data-test="tag-create-submit" :disabled="saving" @click="submitCreate">
        {{ $t('common.save') }}
      </button>
      <button type="button" class="ghost" data-test="tag-create-cancel" @click="cancelCreate">
        {{ $t('common.cancel') }}
      </button>
    </div>
    <p v-if="createError" class="error" data-test="tag-create-error">{{ createError }}</p>
  </div>
</template>

<style scoped>
.tag-picker {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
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
  cursor: pointer;
  transition:
    background 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}
.tag-chip:hover {
  filter: none;
  border-color: color-mix(in srgb, var(--c) 45%, var(--border));
}
/* selected: a wash of the tag's colour with no outline, as the chip looks on a
   task card; the border stays transparent so the pill keeps its size */
.tag-chip.selected,
.tag-chip.selected:hover {
  background: color-mix(in srgb, var(--c) 22%, var(--surface));
  border-color: transparent;
  color: color-mix(in srgb, var(--c) 72%, var(--text));
  font-weight: 600;
}
/* an archived tag that is only shown because it's on this task — same shape,
   dashed so it reads as "kept" rather than "offered" */
.tag-chip.archived {
  border-style: dashed;
}
/* the way in, not a tag: no colour of its own, dashed like an outline waiting
   to be filled */
.add-chip {
  border-style: dashed;
}
.add-chip:hover {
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
.create-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.swatches {
  display: flex;
  gap: var(--space-2);
}
.swatch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  color: #fff;
  box-shadow: 0 0 0 1px var(--border);
}
.swatch-btn.sel {
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--text);
}
.swatch-check {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}
.name-input {
  flex: 1 1 10rem;
  min-width: 8rem;
}
.error {
  margin: 0;
  color: var(--danger);
  font-size: 0.85rem;
}
</style>
