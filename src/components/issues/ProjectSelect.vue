<script setup lang="ts">
import type { Project } from '@/domain/types'

// Where a new task will land. Shown wherever the panel can create one — the
// list and the detail view — so the destination is never implicit.
defineProps<{ projects: Project[] }>()
const projectId = defineModel<string>({ required: true })
</script>

<template>
  <label class="field">
    <span class="lbl">{{ $t('issues.project') }}</span>
    <select v-model="projectId" data-test="issue-project">
      <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
  </label>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
</style>
