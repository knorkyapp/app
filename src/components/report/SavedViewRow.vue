<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { Check, Pencil, Trash2, X } from '@lucide/vue'
import type { SavedView } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

// One saved view in the report's views menu: its name, which applies it, and
// its rename and delete buttons. Renamed in place; Escape in the name field
// leaves the rename, not the menu.
const props = defineProps<{ view: SavedView; active: boolean; renaming: boolean }>()
const emit = defineEmits<{
  apply: []
  startRename: []
  rename: [name: string]
  cancelRename: []
  delete: []
}>()

const draft = ref('')
const field = ref<HTMLInputElement | null>(null)

// The field opens with the current name selected, ready to type over: once,
// as it opens. Selected again on every keystroke, each one would replace
// everything typed before it.
watch(
  () => props.renaming,
  async (now) => {
    if (!now) return
    draft.value = props.view.name
    await nextTick()
    field.value?.select()
  },
  { immediate: true },
)

function confirm() {
  const name = draft.value.trim()
  if (name && name !== props.view.name) emit('rename', name)
  else emit('cancelRename')
}
</script>

<template>
  <li :data-view-id="view.id">
    <div v-if="renaming" class="row renaming">
      <input
        ref="field"
        v-model="draft"
        type="text"
        name="saved-view-rename"
        autocomplete="off"
        class="row-input"
        data-test="view-rename-input"
        :aria-label="$t('report.views.rename')"
        @keydown.enter.prevent="confirm"
        @keydown.escape.stop.prevent="emit('cancelRename')"
      />
      <BaseButton
        variant="plain"
        class="row-action confirm"
        data-test="view-rename-save"
        :title="$t('common.save')"
        :aria-label="$t('common.save')"
        @click="confirm"
      >
        <Check :size="14" />
      </BaseButton>
      <BaseButton
        variant="plain"
        class="row-action"
        data-test="view-rename-cancel"
        :title="$t('common.cancel')"
        :aria-label="$t('common.cancel')"
        @click="emit('cancelRename')"
      >
        <X :size="14" />
      </BaseButton>
    </div>

    <div v-else class="row" :class="{ active }">
      <BaseButton variant="plain" class="row-name" data-test="saved-view" @click="emit('apply')">
        <Check v-if="active" :size="13" class="tick" aria-hidden="true" />
        <span class="row-text">{{ view.name }}</span>
      </BaseButton>
      <BaseButton
        variant="plain"
        class="row-action"
        data-test="view-rename-start"
        :title="$t('report.views.rename')"
        :aria-label="$t('report.views.rename')"
        @click="emit('startRename')"
      >
        <Pencil :size="14" />
      </BaseButton>
      <BaseButton
        variant="plain"
        class="row-action danger"
        data-test="view-delete"
        :title="$t('report.views.delete')"
        :aria-label="$t('report.views.delete')"
        @click="emit('delete')"
      >
        <Trash2 :size="14" />
      </BaseButton>
    </div>
  </li>
</template>

<style scoped>
/* The row owns the highlight and the hover; the buttons inside are transparent
   so hovering anywhere on the row reads as one target, the way the sidebar's
   client rows do. */
.row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding-right: var(--space-1);
  border-radius: var(--radius-sm);
  color: var(--text);
}
.row:hover {
  background: var(--surface-hover);
}
.row.active {
  color: var(--primary);
}
.row-name {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font-weight: 500;
  text-align: left;
}
.row-name:hover {
  filter: none;
}
.row.active .row-name {
  font-weight: 600;
}
.tick {
  flex: none;
}
.row-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 24px boxes: small enough to sit inside a list row, large enough to hit. They
   stay dim until the row is hovered or one of them has focus, so a list of ten
   views doesn't read as a wall of icons. */
.row-action {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  opacity: 0;
  transition:
    opacity 0.12s ease,
    background 0.12s ease,
    color 0.12s ease;
}
.row:hover .row-action,
.row:focus-within .row-action,
.renaming .row-action {
  opacity: 1;
}
.row-action:hover {
  filter: none;
  background: var(--surface);
  color: var(--text);
}
.row-action:focus-visible {
  opacity: 1;
}
.row-action.danger:hover {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: var(--danger);
}
.row-action.confirm:hover {
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  color: var(--primary);
}
.row.renaming {
  gap: var(--space-1);
  padding: var(--space-1);
}
.row-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.9rem;
}
</style>
