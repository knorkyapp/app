<script setup lang="ts">
import { computed, ref } from 'vue'
import PlacePicker from '@/components/PlacePicker.vue'
import { placeOfProject, taskProjectOf, type Place } from '@/domain/place'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'

// Where a new task will land. Shown wherever the panel can create one — the
// list and the detail view — so the destination is never implicit. The panel
// keeps a project id; the place picker works on the place it stands for.
const projectId = defineModel<string>({ required: true })
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()

// A workspace with nothing in it yet has no project id to keep: it is held
// here, until something in it is chosen or made.
const empty = ref('')
const place = computed<Place>({
  get: () =>
    placeOfProject(projectId.value, { clients: clients.items, projects: projects.items }) ?? {
      workspaceId: empty.value || (workspaces.items[0]?.id ?? ''),
      clientId: null,
      projectId: null,
    },
  set: (next) => {
    empty.value = next.workspaceId
    projectId.value = taskProjectOf(next)
  },
})
</script>

<template>
  <div class="issue-place" role="group" :aria-label="$t('issues.project')" data-test="issue-place">
    <span class="lbl" aria-hidden="true">{{ $t('issues.project') }}</span>
    <PlacePicker
      v-model="place"
      class="boxes"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      name="issue"
      suggest
    />
  </div>
</template>

<style scoped>
.issue-place {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
/* the panel can be 280px wide */
.issue-place .boxes {
  flex-wrap: wrap;
}
</style>
