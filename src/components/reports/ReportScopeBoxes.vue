<script setup lang="ts">
import { computed } from 'vue'
import PlacePicker from '@/components/PlacePicker.vue'
import type { Place } from '@/domain/place'
import { useReportScopeOptions } from '@/composables/useReportScopeOptions'
import { ALL_ID, type ReportScope, type ScopeBox } from '@/utils/reportScope'

// What the Reports page adds up, chosen in the place picker as a filter. The
// page owns the choice (it lives in the address); this only shows it and
// reports a pick.
const props = defineProps<{ scope: ReportScope }>()
const emit = defineEmits<{ pick: [box: ScopeBox, id: string] }>()

const { workspaces, clients, projects } = useReportScopeOptions(() => props.scope)
const place = computed<Place>(() => ({
  ...props.scope,
  workspaceId: props.scope.workspaceId ?? '',
}))

/** The lowest thing that was picked: what is above it follows from it (pickScope). */
function onPick(next: Place): void {
  const now = place.value
  if (next.projectId && next.projectId !== now.projectId) emit('pick', 'project', next.projectId)
  else if (next.clientId && next.clientId !== now.clientId) emit('pick', 'client', next.clientId)
  else if (next.workspaceId !== now.workspaceId) {
    emit('pick', 'workspace', next.workspaceId || ALL_ID)
  } else if (next.clientId !== now.clientId) emit('pick', 'client', ALL_ID)
  else if (next.projectId !== now.projectId) emit('pick', 'project', ALL_ID)
}
</script>

<template>
  <!-- one workspace has nothing to choose between -->
  <PlacePicker
    class="scope-boxes"
    role="group"
    :aria-label="$t('reports.scope')"
    :model-value="place"
    :workspaces="workspaces"
    :clients="clients"
    :projects="projects"
    :hide-workspace="workspaces.length < 2"
    name="report"
    filter
    @update:model-value="onPick"
  />
</template>
