<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useTaskFieldsStore, type FieldPlace } from '@/stores/taskFields'
import WorkspaceFieldRow from './WorkspaceFieldRow.vue'
import WorkspaceFieldAddForm from './WorkspaceFieldAddForm.vue'

// The task fields of one place: a workspace (every task in it shows them), a
// client (the tasks of its projects) or a project (its own tasks), under
// Fields in a task's details. Each change saves on its own; the page's Save
// button is not involved.
const props = defineProps<{ workspaceId: string; clientId?: string; projectId?: string }>()

const store = useTaskFieldsStore()
onMounted(() => void store.loadAll())

const place = computed<FieldPlace>(() => ({
  workspaceId: props.workspaceId,
  clientId: props.clientId ?? null,
  projectId: props.projectId ?? null,
}))
const kind = computed(() => (props.projectId ? 'project' : props.clientId ? 'client' : 'workspace'))
const fields = computed(() => store.forPlace(place.value))
const intro = computed(
  () =>
    ({
      workspace: 'taskFields.intro',
      client: 'taskFields.introClient',
      project: 'taskFields.introProject',
    })[kind.value],
)
</script>

<template>
  <section class="card fields-card" :data-test="`${kind}-fields`">
    <h2>{{ $t('taskFields.title') }}</h2>
    <p class="muted intro" data-test="fields-intro">{{ $t(intro) }}</p>
    <ul v-if="fields.length" class="list">
      <WorkspaceFieldRow
        v-for="(f, i) in fields"
        :key="f.id"
        :field="f"
        :first="i === 0"
        :last="i === fields.length - 1"
      />
    </ul>
    <WorkspaceFieldAddForm :place="place" />
  </section>
</template>

<style scoped>
.fields-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-6);
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.intro {
  margin: 0;
  font-size: 0.85rem;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
