<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import TaskDetails from '@/components/TaskDetails.vue'
import TaskPlayer from '@/components/TaskPlayer.vue'

const route = useRoute('/task/[id]/edit')
const router = useRouter()
const { t } = useI18n()
const tasks = useTasksStore()
const projects = useProjectsStore()
const clients = useClientsStore()

const id = computed(() => route.params.id)
const task = computed(() => tasks.lookup.get(id.value) ?? null)
const clientName = computed(() => {
  const projectId = task.value?.projectId
  const clientId = projectId ? projects.lookup.get(projectId)?.clientId : undefined
  return clientId ? (clients.lookup.get(clientId)?.name ?? null) : null
})

// gate the not-found card on a completed load, so a direct load/reload of the
// edit URL doesn't flash "Task not found" before the stores are populated
const loaded = ref(false)
onMounted(async () => {
  await Promise.all([tasks.loadAll(), projects.loadAll(), clients.loadAll()])
  loaded.value = true
})

const crumbs = computed(() => [
  { label: t('nav.clients'), to: '/clients', inTitleBar: true },
  { label: clientName.value ?? '…', to: '/', inTitleBar: true },
  { label: task.value?.title ?? '…' },
])

useBreadcrumbs(crumbs)
</script>

<template>
  <section class="page stack">
    <TaskPlayer v-if="task" :task="task" />
    <div v-if="task" class="card task-card">
      <TaskDetails :task="task" title-in-player @deleted="router.replace('/')" />
    </div>
    <p v-else-if="loaded" class="card muted" data-test="task-missing">
      {{ $t('taskInfo.notFound') }}
    </p>
  </section>
</template>

<style scoped>
.task-card {
  padding: var(--space-6);
}
</style>
