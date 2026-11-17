<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The views menu's last part: keep the report on screen under a new name.
// Apart from the list above it, because it acts on the report, not on a row.
const emit = defineEmits<{ save: [name: string] }>()

const name = ref('')
const field = ref<HTMLInputElement | null>(null)
const canSave = computed(() => name.value.trim().length > 0)

function save() {
  const trimmed = name.value.trim()
  if (trimmed) emit('save', trimmed)
}

defineExpose({
  focus: () => field.value?.focus(),
  /** Empties the field once the view is saved. */
  clear: () => (name.value = ''),
})
</script>

<template>
  <div class="save-section">
    <p class="menu-label">{{ $t('report.views.save') }}</p>
    <div class="save-row">
      <input
        ref="field"
        v-model="name"
        type="text"
        name="saved-view-name"
        autocomplete="off"
        class="row-input"
        data-test="view-name"
        :aria-label="$t('report.views.save')"
        :placeholder="$t('report.views.namePlaceholder')"
        @keydown.enter.prevent="save"
      />
      <BaseButton
        variant="plain"
        class="save-btn"
        :disabled="!canSave"
        data-test="view-save"
        :title="$t('report.views.saveAs')"
        @click="save"
      >
        <Plus :size="14" aria-hidden="true" />
        {{ $t('report.views.saveAs') }}
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.save-section {
  margin-top: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}
.menu-label {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.save-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-1) var(--space-1);
}
.row-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.9rem;
}
.save-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  font-size: 0.85rem;
}
.save-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  filter: none;
}
</style>
