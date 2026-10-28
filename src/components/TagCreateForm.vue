<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { useTagsStore } from '@/stores/tags'
import { TAG_COLOR_PRESETS } from '@/utils/colors'

// Makes a tag from the task side. Settings owns the tag list, but a tag is
// almost always wanted while looking at the task that needs it, and walking to
// settings and back loses the task. It writes through the tags store (the same
// path the settings page uses, which reloads both lists) and hands the new
// tag's id to TagPicker, which puts it on the task straight away.
const props = defineProps<{ workspaceId: string }>()
const emit = defineEmits<{ created: [string]; cancel: [] }>()

const { t } = useI18n()
const tags = useTagsStore()

const newName = ref('')
const newColor = ref<string>(TAG_COLOR_PRESETS[0])
const createError = ref('')
const saving = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

onMounted(() => void nextTick(() => nameInput.value?.focus()))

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
    emit('created', created.id)
  } catch (e) {
    createError.value = t('tags.createFailed', { error: (e as Error).message })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="tag-create">
    <div class="create-row" data-test="tag-create-row">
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
        @keyup.escape.stop="emit('cancel')"
      />
      <button type="button" data-test="tag-create-submit" :disabled="saving" @click="submitCreate">
        {{ $t('common.save') }}
      </button>
      <button type="button" class="ghost" data-test="tag-create-cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </button>
    </div>
    <p v-if="createError" class="error" data-test="tag-create-error">{{ createError }}</p>
  </div>
</template>

<style scoped>
.tag-create {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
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
