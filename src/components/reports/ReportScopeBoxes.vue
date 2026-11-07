<script setup lang="ts">
import SelectPill from '@/components/SelectPill.vue'
import { useReportScopeOptions } from '@/composables/useReportScopeOptions'
import { ALL_ID, type ReportScope, type ScopeBox } from '@/utils/reportScope'

// What the Reports page adds up: workspace → client → project, each with
// "All". The page owns the choice (it lives in the address); this only shows
// it and reports a pick.
const props = defineProps<{ scope: ReportScope }>()
const emit = defineEmits<{ pick: [box: ScopeBox, id: string] }>()

const { workspaceOptions, clientOptions, projectOptions, showWorkspace } = useReportScopeOptions(
  () => props.scope,
)
</script>

<template>
  <div class="scope-boxes" role="group" :aria-label="$t('reports.scope')">
    <SelectPill
      v-if="showWorkspace"
      :model-value="scope.workspaceId ?? ALL_ID"
      :options="workspaceOptions"
      :label="$t('task.workspace')"
      testid="report-workspace"
      @update:model-value="emit('pick', 'workspace', $event)"
    />
    <SelectPill
      :model-value="scope.clientId ?? ALL_ID"
      :options="clientOptions"
      :label="$t('task.client')"
      testid="report-client"
      @update:model-value="emit('pick', 'client', $event)"
    />
    <SelectPill
      :model-value="scope.projectId ?? ALL_ID"
      :options="projectOptions"
      :label="$t('task.project')"
      testid="report-project"
      @update:model-value="emit('pick', 'project', $event)"
    />
  </div>
</template>

<style scoped>
/* wraps on a narrow screen: each box keeps its own width instead of being cut */
.scope-boxes {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
}
</style>
