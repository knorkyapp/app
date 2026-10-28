<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useTaskFieldsStore } from '@/stores/taskFields'
import WorkspaceFieldRow from './WorkspaceFieldRow.vue'
import WorkspaceFieldAddForm from './WorkspaceFieldAddForm.vue'

// The workspace's task fields: what every task in it shows under Fields, in
// its details. Each change saves on its own; the workspace form's Save button
// is not involved.
const props = defineProps<{ workspaceId: string }>()

const store = useTaskFieldsStore()
onMounted(() => void store.loadAll())

const fields = computed(() => store.forWorkspace(props.workspaceId))
</script>

<template>
  <section class="card fields-card" data-test="workspace-fields">
    <h2>{{ $t('taskFields.title') }}</h2>
    <p class="muted intro" data-test="fields-intro">{{ $t('taskFields.intro') }}</p>
    <ul v-if="fields.length" class="list">
      <WorkspaceFieldRow
        v-for="(f, i) in fields"
        :key="f.id"
        :field="f"
        :first="i === 0"
        :last="i === fields.length - 1"
      />
    </ul>
    <WorkspaceFieldAddForm :workspace-id="workspaceId" />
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
