<script setup lang="ts">
import PlanReadOnlyNotice from '@/components/plan/PlanReadOnlyNotice.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useTagsStore } from '@/stores/tags'
import { useTimerStore } from '@/stores/timer'
import { useEntriesStore } from '@/stores/entries'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useSettingsStore } from '@/stores/settings'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import ProjectModal from '@/components/ProjectModal.vue'
import TaskModal from '@/components/TaskModal.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import EditTimeModal from '@/components/EditTimeModal.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import WorkGoalCard from '@/components/WorkGoalCard.vue'
import ClientTopSlot from '@/dashboard/ClientTopSlot.vue'
import TasksPageSkeleton from '@/components/tasks/TasksPageSkeleton.vue'
import TasksScopeBar from '@/components/tasks/TasksScopeBar.vue'
import ProjectTabs from '@/components/tasks/ProjectTabs.vue'
import ProjectTaskGroup from '@/components/tasks/ProjectTaskGroup.vue'
import { provideTaskList } from '@/components/tasks/taskListContext'
import { goalCardRange, useDashboardStats } from '@/composables/useDashboardStats'
import { clientScope } from '@/utils/reportScope'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { useNewTaskDialog } from '@/composables/useCreateTask'
import { useDataLoading } from '@/composables/useDataLoading'
import { useTaskScope } from '@/composables/useTaskScope'
import { useTaskGroups } from '@/composables/useTaskGroups'
import { useTaskDrag } from '@/composables/useTaskDrag'
import { useTaskTimerActions, todayRange } from '@/composables/useTaskTimerActions'
import { useHighlightScroll } from '@/composables/useHighlightScroll'
import { useTaskListKeys } from '@/composables/useTaskListKeys'
import { useNewLooseProject } from '@/composables/useNewLooseProject'
import { restoreScope } from '@/composables/useScopeRestore'
import type { Task, Project } from '@/domain/types'
import { defaultProjectId, isDefaultProject } from '@/domain/defaultProject'
import NotesSection from '@/components/notes/NotesSection.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The tasks page: the selected client's (or loose project's) open tasks per
// project, with its header, project pills and the dialogs its cards open.
const projects = useProjectsStore()
const tasks = useTasksStore()
const taskLinks = useTaskLinksStore()
const tags = useTagsStore()
const timer = useTimerStore()
const entries = useEntriesStore()
const clients = useClientsStore()
const workspaces = useWorkspacesStore()
const view = useViewStore()
const settings = useSettingsStore()
const { t } = useI18n()
const router = useRouter()
const newLoose = useNewLooseProject()

const { selectedClient, looseProject, scopedProjects, visibleProjects, scopeLabel } = useTaskScope()
const filterQuery = ref('')
const { filtering, groups } = useTaskGroups(visibleProjects, filterQuery)
const loading = useDataLoading()
// Until the clients and projects are there, an empty page says "loading", not
// "add a client" or "no projects": nothing on it is known to be missing yet.
const listLoading = computed(
  () =>
    (clients.items.length === 0 && !looseProject.value && loading.clients.value) ||
    (scopedProjects.value.length === 0 && loading.projects.value),
)
// The page's first load, which ends by restoring the client used last: until
// then the page is a skeleton, so its parts arrive at once and nothing claims
// there is no client yet.
const firstLoadDone = ref(false)
const pageLoading = computed(() => !firstLoadDone.value || listLoading.value)

// the goal widget starts compact; the header chevron expands it to the full card in place
const goalExpanded = ref(false)
// compact client dashboard above the tasks; refresh when a timer starts/stops
const {
  stats: clientStats,
  daily,
  weekMs,
  monthMs,
  reload: reloadStats,
} = useDashboardStats(
  () => clientScope(view.selectedClientId),
  () => goalCardRange(goalExpanded.value, settings.weekStart),
)
watch(
  () => timer.runningEntries.length > 0,
  () => void reloadStats(),
)
const hasGoal = computed(() => (selectedClient.value?.goals.length ?? 0) > 0)

useBreadcrumbs(
  computed(() =>
    scopeLabel.value
      ? [
          { label: t('nav.clients'), to: '/clients', inTitleBar: true },
          { label: scopeLabel.value, inTitleBar: true },
        ]
      : [{ label: t('nav.tasks') }],
  ),
)

const showProjectModal = ref(false)
const editingProject = ref<Project | null>(null)

// task info drawer, and the edit-time modal (click a task's tracked total)
const infoTaskId = ref<string | null>(null)
const infoTask = computed(() =>
  infoTaskId.value ? (tasks.lookup.get(infoTaskId.value) ?? null) : null,
)
const editTimeTaskId = ref<string | null>(null)
const editTimeTask = computed(() =>
  editTimeTaskId.value ? (tasks.lookup.get(editTimeTaskId.value) ?? null) : null,
)

// with a client picked, a project of it; otherwise one without a client
function openCreateProject() {
  editingProject.value = null
  showProjectModal.value = true
}
function openEditProject(p: Project) {
  editingProject.value = p
  showProjectModal.value = true
}
async function onProjectSubmit(payload: { name: string; color: string }) {
  if (editingProject.value) {
    await projects.update(
      { ...editingProject.value, name: payload.name, color: payload.color },
      editingProject.value,
    )
  } else {
    const clientId = view.selectedClientId
    if (!clientId) {
      await newLoose.create(payload)
      showProjectModal.value = false
      return
    }
    const client = clients.lookup.get(clientId)
    const created = await projects.create({
      name: payload.name,
      color: payload.color,
      clientId,
      workspaceId: client?.workspaceId ?? view.selectedWorkspaceId!,
    })
    view.selectProject(created.id) // jump to the new project's tab
  }
  showProjectModal.value = false
  editingProject.value = null
}

// create a task (from an empty project group, or a client with none)
const clientNoProjectId = computed(() =>
  view.selectedClientId ? defaultProjectId(view.selectedClientId) : '',
)
const showTaskModal = ref(false)
const taskPreselect = ref('')
function openCreateTask(projectId: string) {
  taskPreselect.value = projectId
  showTaskModal.value = true
}
const { onCreate: createTask } = useNewTaskDialog(
  () => (showTaskModal.value = false),
  () => Promise.all([tasks.loadAll(), tasks.loadTotals(), taskLinks.loadAll()]),
)

const actions = useTaskTimerActions()
provideTaskList({
  ...actions,
  ...useTaskDrag(),
  // a drag sets a task's own place, which only the own order shows
  canDrag: computed(() => settings.taskSort === 'own'),
  rename: (task: Task, title: string) => void tasks.update({ ...task, title }, task),
  info: (task: Task) => (infoTaskId.value = task.id),
  editTime: (task: Task) => (editTimeTaskId.value = task.id),
  ungroup: (task: Task) => void tasks.ungroup(task.id),
})

async function refresh() {
  try {
    await load()
  } finally {
    firstLoadDone.value = true
  }
}
async function load() {
  await Promise.all([
    projects.load(),
    clients.load(),
    clients.loadAll(),
    tasks.loadAll(),
    tasks.loadTotals(),
    taskLinks.loadAll(), // feeds the issue badge on each card
    tags.loadAll(), // feeds the tag chips on each card (lookup by id)
    timer.init(),
    entries.load(todayRange()),
  ])
  // the last-used client or project, if App's restore has not picked one yet
  await restoreScope()
}

onMounted(refresh)
useHighlightScroll()
// the page holds every project group and done section: arrows cross them all
const pageEl = ref<HTMLElement | null>(null)
useTaskListKeys(pageEl)
</script>

<template>
  <section ref="pageEl" class="page stack">
    <TasksPageSkeleton v-if="pageLoading" />
    <template v-else>
      <TasksScopeBar
        :stats="clientStats"
        @edit-project="openEditProject"
        @new-project="openCreateProject"
        @add-task="openCreateTask"
      />
      <PlanReadOnlyNotice />

      <ClientTopSlot v-if="selectedClient" :client-id="selectedClient.id">
        <WorkGoalCard
          v-if="hasGoal"
          :compact="!goalExpanded"
          toggleable
          :daily="daily"
          data-test="work-goal-card"
          :goals="selectedClient.goals"
          :week-ms="weekMs"
          :month-ms="monthMs"
          @toggle="goalExpanded = !goalExpanded"
        />
      </ClientTopSlot>

      <ProjectTabs
        v-model:query="filterQuery"
        :projects="scopedProjects"
        @add-project="openCreateProject"
      />

      <!-- the switch on notes: the scope's notes in place of its tasks -->
      <NotesSection v-if="view.pageTab === 'notes' && (selectedClient || looseProject)" />
      <!-- nothing picked: a project is all it takes to track time, a client is optional -->
      <div
        v-else-if="!selectedClient && !looseProject"
        class="card stack empty-start"
        data-test="tasks-start"
      >
        <p class="muted">{{ $t('tasks.startHint') }}</p>
        <div class="start-actions">
          <BaseButton variant="primary" data-test="start-new-project" @click="openCreateProject">
            {{ $t('tasks.newProject') }}
          </BaseButton>
          <BaseButton data-test="start-new-client" @click="router.push('/clients/new')">
            {{ $t('tasks.newClient') }}
          </BaseButton>
        </div>
      </div>
      <!-- a client's tasks need no project: a task is the first thing offered -->
      <div v-else-if="scopedProjects.length === 0" class="card stack empty-projects">
        <p class="muted">{{ $t('tasks.clientEmpty') }}</p>
        <div class="start-actions">
          <BaseButton
            variant="primary"
            data-test="empty-add-task"
            @click="openCreateTask(clientNoProjectId)"
          >
            {{ $t('task.new') }}
          </BaseButton>
          <BaseButton data-test="empty-add-project" @click="openCreateProject">
            {{ $t('tasks.newProject') }}
          </BaseButton>
        </div>
      </div>
      <p
        v-else-if="filtering && groups.length === 0"
        class="card muted"
        data-test="task-filter-empty"
      >
        {{ $t('tasks.filterNoMatches', { query: filterQuery.trim() }) }}
      </p>
      <p v-else-if="groups.length === 0" class="card muted">{{ $t('tasks.noTasksInView') }}</p>

      <p
        v-if="view.pageTab !== 'notes' && settings.taskSort !== 'own' && groups.length > 0"
        class="sorted-hint muted"
        data-test="task-sorted-hint"
      >
        {{ $t('tasks.sortedHint', { sort: $t(`tasks.sort.${settings.taskSort}`) }) }}
        <BaseButton
          variant="ghost"
          size="sm"
          data-test="task-sort-own"
          @click="settings.taskSort = 'own'"
        >
          {{ $t('tasks.sortOwnOrder') }}
        </BaseButton>
      </p>

      <ProjectTaskGroup
        v-for="g in view.pageTab === 'notes' ? [] : groups"
        :key="g.project.id"
        :group="g"
        :show-head="!looseProject && (groups.length > 1 || !isDefaultProject(g.project))"
        :filtering="filtering"
        @add-task="openCreateTask"
        @edit-project="openEditProject"
      />
    </template>

    <ProjectModal
      v-if="showProjectModal"
      :initial-name="editingProject?.name"
      :initial-color="editingProject?.color"
      :title="editingProject ? $t('tasks.editProject') : $t('tasks.newProject')"
      :submit-label="editingProject ? $t('common.save') : $t('common.create')"
      @submit="onProjectSubmit"
      @close="showProjectModal = false"
    />
    <TaskModal
      v-if="showTaskModal"
      ref="taskModal"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      :preset-workspace-id="view.selectedWorkspaceId ?? undefined"
      :preset-client-id="view.selectedClientId ?? undefined"
      :preset-project-id="taskPreselect"
      @create="createTask"
      @close="showTaskModal = false"
    />
    <TaskDrawer v-if="infoTask" :task="infoTask" @close="infoTaskId = null" />
    <EditTimeModal
      v-if="editTimeTask"
      :task="editTimeTask"
      @saved="refreshAfterTimeEdit"
      @close="editTimeTaskId = null"
    />
    <ConfirmDialog
      v-if="actions.pendingStartId.value"
      :title="$t('task.reopenTitle')"
      :message="$t('task.reopenBody')"
      :confirm-label="$t('task.reopenConfirm')"
      @confirm="actions.confirmStart"
      @cancel="actions.cancelStart"
    />
  </section>
</template>

<style scoped>
.empty-projects,
.empty-start {
  align-items: flex-start;
}
.sorted-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-size: 0.85rem;
}
.start-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
