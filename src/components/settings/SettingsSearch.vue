<script setup lang="ts">
import { Search, X } from '@lucide/vue'
import { useSettingsSearch } from '@/composables/useSettingsSearch'
import BaseButton from '@/components/ui/BaseButton.vue'

const { query, active } = useSettingsSearch()
</script>

<template>
  <div class="field">
    <Search :size="16" class="field-icon" aria-hidden="true" />
    <input
      v-model="query"
      type="search"
      data-test="settings-search"
      :placeholder="$t('settings.search.placeholder')"
      :aria-label="$t('settings.search.label')"
      @keyup.escape="query = ''"
    />
    <BaseButton
      v-if="active"
      variant="plain"
      class="clear"
      data-test="settings-search-clear"
      :aria-label="$t('settings.search.clear')"
      @click="query = ''"
    >
      <X :size="14" />
    </BaseButton>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.field:focus-within {
  border-color: var(--primary);
}
.field-icon {
  flex: none;
  color: var(--text-muted);
}
.field input {
  flex: 1 1 auto;
  min-width: 0;
  border: none;
  background: transparent;
  padding: var(--space-1) 0;
  font-size: 0.9rem;
}
.field input:focus {
  outline: none;
}
/* the native search clear button would duplicate ours */
.field input::-webkit-search-cancel-button {
  display: none;
}
.clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  padding: 2px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.clear:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
