<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Pencil, ChevronRight, LayoutDashboard, Plus, ArrowRight, Search, X } from '@lucide/vue'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { matchesTaskQuery } from '@/utils/taskMatch'
import { useTagsStore } from '@/stores/tags'
import { useTimerStore } from '@/stores/timer'
import { useEntriesStore } from '@/stores/entries'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useToastsStore } from '@/stores/toasts'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import ProjectModal from '@/components/ProjectModal.vue'
import TaskModal from '@/components/TaskModal.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import TaskCard from '@/components/TaskCard.vue'
import EditTimeModal from '@/components/EditTimeModal.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import StatsBar from '@/components/StatsBar.vue'
import WorkGoalCard from '@/components/WorkGoalCard.vue'
import { useDashboardStats } from '@/composables/useDashboardStats'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { useCreateTask, type NewTaskPayload } from '@/composables/useCreateTask'
import { useElapsed } from '@/composables/useElapsed'
import { relativeBucket, coarseBucket } from '@/utils/datetime'
import { DONE_INLINE_MONTHS, isWithinMonths, doneDate } from '@/utils/doneTasks'
import { sectionRows, type DateBucket } from '@/utils/taskSections'
import { useSettingsStore } from '@/stores/settings'
import { entityGlyph } from '@/utils/glyph'
import type { Tag, Task, Project } from '@/domain/types'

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
const toasts = useToastsStore()
const router = useRouter()
const { t } = useI18n()

function openDashboardStats() {
  router.push('/client')
}

// Drive a reactive `now` via a single rAF loop so all task totals tick together.
// We tick whenever *any* timer is running (not just the primary one) so parallel
// task cards update at the divided rate via liveCreditedFor.
const { elapsedMs: _tick } = useElapsed(() => (timer.runningEntries.length > 0 ? 0 : null))
const now = computed<number>(() => {
  void _tick.value // subscribe to the rAF loop
  return Date.now()
})

// compact client dashboard above the tasks; refresh when a timer starts/stops
const {
  stats: clientStats,
  daily,
  weekMs,
  monthMs,
  reload: reloadStats,
} = useDashboardStats(() => view.selectedClientId)
// the goal widget starts compact; the header chevron expands it to the full card in place
const goalExpanded = ref(false)
watch(
  () => timer.runningEntries.length > 0,
  () => void reloadStats(),
)

// the selected client + whether it carries a work-time goal (drives the goal widget)
const selectedClient = computed(() => {
  const id = view.selectedClientId
  if (!id) return null
  return clients.items.find((c) => c.id === id) ?? clients.lookup.get(id) ?? null
})
const hasGoal = computed(() => (selectedClient.value?.goals.length ?? 0) > 0)

async function renameTask(t: Task, title: string) {
  await tasks.update({ ...t, title }, t)
}

// A task stores tag ids only, so the card is handed the tags themselves. Ids
// with no tag behind them (a deleted tag, or a list not loaded yet) are dropped
// rather than shown raw — a bare uuid on a card says nothing to anyone.
function tagsOf(task: Task): Tag[] {
  return (task.tagIds ?? []).flatMap((id) => {
    const tag = tags.lookup.get(id)
    return tag ? [tag] : []
  })
}

// The date heading a moment falls under. Either coarse (four broad ranges) or
// granular (relative dates), per the setting — one choice for the open list and
// the Done section alike, so both read the same way.
function bucketOf(iso: string, now = new Date()): DateBucket {
  if (!settings.coarseDoneGrouping) return relativeBucket(iso, settings.locale, now)
  const c = coarseBucket(iso, now)
  return { key: c.key, label: t(c.labelKey), order: c.order }
}

// Split a project's done tasks into date groups (most recent first), keyed by when
// the task was last worked (falling back to when it was updated).
function doneBuckets(list: Task[]): { key: string; label: string; tasks: Task[] }[] {
  const now = new Date()
  const groups = new Map<string, { label: string; order: number; tasks: Task[] }>()
  for (const task of list) {
    const b = bucketOf(doneDate(task, tasks.lastWorked), now)
    const g = groups.get(b.key) ?? { label: b.label, order: b.order, tasks: [] }
    g.tasks.push(task)
    groups.set(b.key, g)
  }
  return [...groups.entries()]
    .sort((a, b) => a[1].order - b[1].order)
    .map(([key, g]) => ({ key, label: g.label, tasks: g.tasks }))
}

function taskTotalMs(taskId: string): number {
  const committed = (tasks.totals.get(taskId) ?? 0) * 1000
  // While this task's timer runs, add only its credited share (divided rate for parallel).
  const runningEntry = timer.runningEntries.find((e) => e.taskId === taskId)
  if (!runningEntry) return committed
  return committed + timer.liveCreditedFor(runningEntry.id, now.value)
}

// drag-and-drop within the task tree: the outer thirds of a card mean "order
// me next to the target", the middle band means "nest me under it" — that one
// gesture set covers reordering, forming/extending a group, and leaving one.
const draggingId = ref<string | null>(null)
const dragOverId = ref<string | null>(null)
type DropZone = 'before' | 'after' | 'group'
const dragZone = ref<DropZone>('before')

function onDragStart(e: DragEvent, t: Task) {
  draggingId.value = t.id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    // Required: without setData the `drop` event never fires in Chromium/WebView2.
    e.dataTransfer.setData('text/plain', t.id)
  }
}
function zoneAt(e: DragEvent): DropZone {
  const el = e.currentTarget as HTMLElement | null
  const rect = el?.getBoundingClientRect()
  const h = rect?.height || 1 // jsdom measures 0 — keep the math defined there too
  const ratio = ((e.clientY ?? 0) - (rect?.top ?? 0)) / h
  if (ratio <= 1 / 3) return 'before'
  if (ratio >= 2 / 3) return 'after'
  return 'group'
}
function onDragOver(e: DragEvent, t: Task) {
  if (!draggingId.value || draggingId.value === t.id) return
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverId.value = t.id
  dragZone.value = zoneAt(e)
}
function onDragEnd() {
  draggingId.value = null
  dragOverId.value = null
  dragZone.value = 'before'
}
async function onDrop(target: Task) {
  const dragId = draggingId.value
  const zone = dragZone.value
  onDragEnd()
  if (!dragId || dragId === target.id) return
  await tasks.move(dragId, target.id, zone)
  // dropping into a folded group must not read as a lost task — open it up
  if (zone === 'group') view.expandGroup(target.parentId ?? target.id)
}

async function ungroupTask(t: Task) {
  await tasks.ungroup(t.id)
}

function todayRange(): { from: string; to: string } {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { from: start.toISOString(), to: end.toISOString() }
}

// The selected loose (client-less) project, if any. Resolved from
// `projects.items`, not `projects.lookup`: `items` is what `projects.create()`
// refreshes, so a project created while this page is open (the sidebar
// "+project" routes to `/`, a no-op when already there) resolves without a
// remount. `lookup` is filled only by `loadAll()`, which runs on mount.
const looseProject = computed(() => {
  const id = view.selectedLooseProjectId
  if (!id) return null
  return projects.items.find((p) => p.id === id) ?? null
})

// projects of the selected client, or the single selected loose project
const scopedProjects = computed(() => {
  if (view.selectedClientId)
    return projects.items.filter((p) => p.clientId === view.selectedClientId)
  if (view.selectedLooseProjectId) {
    const p = projects.items.find((x) => x.id === view.selectedLooseProjectId)
    return p ? [p] : []
  }
  return []
})

// then narrowed by the project filter
const visibleProjects = computed(() =>
  view.selectedProjectId === 'all'
    ? scopedProjects.value
    : scopedProjects.value.filter((p) => p.id === view.selectedProjectId),
)

// In-page filter over the open tasks. Deliberately not the global search
// palette (TaskSearch): that one crosses every client and navigates away, while
// this narrows the list already on screen and leaves it where it is.
const filterQuery = ref('')
const filterShown = ref(false)
const filterInput = ref<HTMLInputElement | null>(null)
const filtering = computed(() => filterQuery.value.trim() !== '')

// title or linked-issue identifier, the same rule the palette uses
function matchesFilter(task: Task): boolean {
  return matchesTaskQuery(task.title, taskLinks.linkFor(task.id), filterQuery.value)
}

async function openFilter() {
  filterShown.value = true
  await nextTick()
  filterInput.value?.focus()
}
function closeFilter() {
  filterShown.value = false
  filterQuery.value = ''
}

// An open but empty field is just a pill taking up more room than it needs to.
// With something typed it stays open, because the list on screen is narrowed and
// collapsing the box would hide the only explanation for what is missing.
function onFilterBlur() {
  if (!filtering.value) closeFilter()
}

// A filter is about the list in front of you; carrying it into another client's
// or project's tasks would silently hide work under a query they never typed.
watch(
  () => [view.selectedClientId, view.selectedProjectId, view.selectedLooseProjectId],
  () => closeFilter(),
)

/**
 * Open tasks of a project as render rows: depth-first over the grouping tree,
 * siblings sorted by sortOrder. Grouping is by `parentId`, but a done or
 * missing ancestor is "transparent" — its children surface one level up instead
 * of vanishing with it.
 */
type TaskRow = { task: Task; depth: number; childCount: number }

function treeRows(active: Task[], all: Task[]): TaskRow[] {
  if (filtering.value) {
    // A filter result speaks for itself: matches render flat so nothing hides
    // inside a subtree and the indent never implies structure the filter broke.
    return active.filter(matchesFilter).map((task) => ({ task, depth: 0, childCount: 0 }))
  }
  const byId = new Map(all.map((t) => [t.id, t]))
  /** nearest live open ancestor, or null for top level */
  const anchorOf = (t: Task): string | null => {
    let p = t.parentId
    while (p) {
      const parent = byId.get(p)
      if (!parent || !parent.done) return p
      p = parent.parentId
    }
    return null
  }
  const children = new Map<string | null, Task[]>()
  for (const t of active) {
    const key = anchorOf(t)
    const list = children.get(key) ?? []
    list.push(t)
    children.set(key, list)
  }
  for (const list of children.values()) list.sort((a, b) => a.sortOrder - b.sortOrder)
  const rows: TaskRow[] = []
  const walk = (parentId: string | null, depth: number) => {
    for (const t of children.get(parentId) ?? []) {
      rows.push({ task: t, depth, childCount: children.get(t.id)?.length ?? 0 })
      // a folded head hides its whole subtree until re-expanded
      if (!view.collapsedGroups.has(t.id)) walk(t.id, depth + 1)
    }
  }
  walk(null, 0)
  return rows
}

const groups = computed(() => {
  const now = new Date()
  return (
    visibleProjects.value
      .map((p) => {
        const list = [...tasks.lookup.values()].filter((t) => t.projectId === p.id)
        const done = list.filter((t) => t.done).sort((a, b) => a.sortOrder - b.sortOrder)
        const active = list.filter((t) => !t.done)
        // the filter reaches the open tasks only — done ones stay as they are,
        // and the section holding them is hidden while a filter is running
        const rows = treeRows(active, list)
        return {
          project: p,
          rows,
          // The open list under last-worked headings, like the Done section
          // below it. The hand-made order survives inside each heading; a
          // subtree never splits across two. See sectionRows.
          sections: sectionRows(rows, tasks.lastWorked, bucketOf, t('tasks.notStarted')),
          // `done` stays complete so the summary count reports every done task;
          // only the rendered list is capped at DONE_INLINE_MONTHS
          done,
          doneRecent: done.filter((t) =>
            isWithinMonths(doneDate(t, tasks.lastWorked), DONE_INLINE_MONTHS, now),
          ),
        }
      })
      // a project with no hit is noise in a filtered view — but with no filter on,
      // an empty project still has to show, so it can offer its "add a task" row
      .filter((g) => !filtering.value || g.rows.length > 0)
  )
})

const scopeLabel = computed(() => {
  const c = view.selectedClientId
  if (!c) return null
  return (
    clients.items.find((x) => x.id === c)?.name ??
    clients.lookup.get(c)?.name ??
    t('common.unnamedClient')
  )
})

// scopebar heading: client name, or the loose project's name labelled as a
// workspace project, or the "no client selected" placeholder
const scopeHeading = computed(() => {
  if (scopeLabel.value) return scopeLabel.value
  if (looseProject.value) return `${t('tasks.looseProjectScope')}: ${looseProject.value.name}`
  return t('tasks.noClientSelected')
})

// identity badge for the current scope, so the header names its client the same
// way the sidebar row does: same colour, same glyph. Null for the no-scope
// placeholder, which has no entity to stand for.
const scopeDot = computed(() => {
  const c = selectedClient.value
  if (c) return { color: c.color, glyph: entityGlyph(c.name, c.icon) }
  const p = looseProject.value
  if (p) return { color: p.color, glyph: entityGlyph(p.name) }
  return null
})

const crumbs = computed(() =>
  scopeLabel.value
    ? [{ label: t('nav.clients'), to: '/clients' }, { label: scopeLabel.value }]
    : [{ label: t('nav.tasks') }],
)

useBreadcrumbs(crumbs)

const showProjectModal = ref(false)
const editingProject = ref<Project | null>(null)

// edit the selected client on its own page
function openClientSettings() {
  if (view.selectedClientId) router.push(`/client/${view.selectedClientId}/edit`)
}

// task info drawer
const infoTaskId = ref<string | null>(null)
const infoTask = computed(() =>
  infoTaskId.value ? (tasks.lookup.get(infoTaskId.value) ?? null) : null,
)
function openInfo(task: Task) {
  infoTaskId.value = task.id
}

// edit-time modal (click a task's tracked total)
const editTimeTaskId = ref<string | null>(null)
const editTimeTask = computed(() =>
  editTimeTaskId.value ? (tasks.lookup.get(editTimeTaskId.value) ?? null) : null,
)
function openEditTime(task: Task) {
  editTimeTaskId.value = task.id
}
async function onTimeSaved() {
  await refreshAfterTimeEdit()
}

function openCreateProject() {
  if (!view.selectedClientId) return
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
    if (!clientId) return // projects always belong to the selected client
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

const anyRunning = computed(() => timer.runningEntries.length > 0)
// 2+ timers run in parallel -> time is credited at a divided rate
const parallelRunning = computed(() => timer.runningEntries.length > 1)

function isRunning(taskId: string): boolean {
  return timer.isTaskRunning(taskId)
}

// create a task (from an empty project group)
const showTaskModal = ref(false)
const taskPreselect = ref('')
function openCreateTask(projectId: string) {
  taskPreselect.value = projectId
  showTaskModal.value = true
}
const { createTask: createTaskFromDialog } = useCreateTask()
async function createTask(payload: NewTaskPayload) {
  if (!(await createTaskFromDialog(payload))) return // the toast said why; keep the dialog
  showTaskModal.value = false
  await Promise.all([tasks.loadAll(), tasks.loadTotals(), taskLinks.loadAll()])
}

async function refresh() {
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
  // default to the first client if neither a client nor a loose project is selected yet
  if (!view.selectedClientId && !view.selectedLooseProjectId && clients.items.length > 0) {
    view.selectClient(clients.items[0].id)
  }
}

onMounted(refresh)

// when navigated here from the running-task popup, scroll the task into view and
// let its card flash; clear the flag once done
watch(
  () => view.highlightTaskId,
  (id) => {
    if (!id) return
    let tries = 0
    const find = () => {
      const el = document.querySelector(`[data-task-id="${id}"]`)
      if (el) {
        // if the task sits in the collapsed "done" section, open it first
        const details = el.closest('details')
        if (details && !details.open) details.open = true
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        // start the clear only once the card is actually on screen (data may load
        // slowly), so the highlight is always visible for a moment
        window.setTimeout(() => {
          if (view.highlightTaskId === id) view.highlightTask(null)
        }, 2200)
        return
      }
      if (tries++ < 120) requestAnimationFrame(find) // wait ~2s for the list to render
    }
    requestAnimationFrame(find)
  },
  { immediate: true },
)

async function reloadTotals() {
  await Promise.all([tasks.loadTotals(), entries.load(todayRange()), tasks.loadAll()])
}

// a completed task pending a "reopen and start?" confirmation (null = no prompt)
const pendingStartId = ref<string | null>(null)

async function onPlay(taskId: string) {
  if (timer.isTaskRunning(taskId)) {
    const e = timer.runningEntries.find((x) => x.taskId === taskId)
    if (e) await timer.stop(e.id)
    await reloadTotals()
    return
  }
  // starting a completed task asks first before reopening it; non-done tasks start directly
  if (tasks.lookup.get(taskId)?.done) {
    pendingStartId.value = taskId
    return
  }
  await timer.start(taskId, '')
  await reloadTotals()
}

async function confirmStart() {
  const id = pendingStartId.value
  pendingStartId.value = null
  if (!id) return
  await timer.start(id, '') // reactivates + starts (shared logic in the timer store)
  await reloadTotals()
}
function cancelStart() {
  pendingStartId.value = null
}

async function onTrackAlongside(taskId: string) {
  await timer.startAlongside(taskId, '')
  await reloadTotals()
}

async function toggleDone(task: Task) {
  const wasDone = task.done
  // marking a running task done: stop only THIS task's timer, not parallel ones
  if (!wasDone && timer.isTaskRunning(task.id)) {
    const entry = timer.runningEntries.find((e) => e.taskId === task.id)
    if (entry) await timer.stop(entry.id)
    await reloadTotals()
  }
  await tasks.toggleDone(task.id, !wasDone)
  await tasks.loadAll()
  // offer an undo when a task is completed (it leaves the active list)
  if (!wasDone) {
    toasts.show({
      message: t('tasks.markedDone', { title: task.title }),
      actionLabel: t('common.undo'),
      onAction: () => void undoDone(task.id),
    })
  }
}

async function undoDone(taskId: string) {
  await tasks.toggleDone(taskId, false)
  await tasks.loadAll()
}
</script>

<template>
  <section class="page stack">
    <header class="scopebar">
      <div class="scope-block" :class="{ 'no-dot': !scopeDot }">
        <span v-if="scopeDot" class="dot scope-dot" :style="{ background: scopeDot.color }">
          {{ scopeDot.glyph }}
        </span>
        <div class="scope-title">
          <h2 class="scope">
            <!-- the name is the shortest path to this client's dashboard; the
                 button beside it keeps that destination visible for anyone who
                 would never think to click a heading -->
            <a
              v-if="view.selectedClientId"
              class="scope-link"
              href="#"
              data-test="client-dashboard-link"
              @click.prevent="openDashboardStats"
            >
              {{ scopeHeading }}
            </a>
            <template v-else>{{ scopeHeading }}</template>
          </h2>
          <button
            v-if="view.selectedClientId"
            class="quiet scope-edit"
            :title="$t('client.settings')"
            :aria-label="$t('client.settings')"
            data-test="client-settings"
            @click="openClientSettings"
          >
            <Pencil :size="15" />
          </button>
          <button
            v-else-if="looseProject"
            class="quiet scope-edit"
            :title="$t('tasks.editProject')"
            :aria-label="$t('tasks.editProject')"
            data-test="edit-loose-project"
            @click="openEditProject(looseProject)"
          >
            <Pencil :size="15" />
          </button>
        </div>
        <StatsBar v-if="view.selectedClientId" class="scope-stats" :stats="clientStats" />
      </div>
      <div class="scopebar-actions">
        <button
          v-if="view.selectedClientId"
          class="quiet action-btn"
          data-test="client-dashboard"
          @click="openDashboardStats"
        >
          <LayoutDashboard :size="15" />
          {{ $t('nav.dashboard') }}
        </button>
      </div>
    </header>

    <WorkGoalCard
      v-if="selectedClient && hasGoal"
      :compact="!goalExpanded"
      toggleable
      :daily="daily"
      data-test="work-goal-card"
      :goals="selectedClient.goals"
      :week-ms="weekMs"
      :month-ms="monthMs"
      @toggle="goalExpanded = !goalExpanded"
    />

    <div class="tabs">
      <button
        class="tab"
        :class="{ active: view.selectedProjectId === 'all' }"
        @click="view.selectProject('all')"
      >
        {{ $t('common.all') }}
      </button>
      <div
        v-for="p in scopedProjects"
        :key="p.id"
        class="tab"
        :class="{ active: view.selectedProjectId === p.id }"
        role="button"
        tabindex="0"
        @click="view.selectProject(p.id)"
        @keyup.enter="view.selectProject(p.id)"
      >
        <span class="dot" :style="{ background: p.color }" />
        <span class="tab-name">{{ p.name }}</span>
        <button
          v-if="view.selectedProjectId === p.id"
          class="tab-edit"
          :data-test="`edit-project-${p.id}`"
          :title="$t('tasks.editProject')"
          @click.stop="openEditProject(p)"
        >
          <Pencil :size="13" />
        </button>
      </div>

      <!-- Adding a project extends this very list, so it sits at its end and
           wraps along with it. Dashed, not solid: the pills beside it are
           filters you select, this one is an action. -->
      <button
        v-if="view.selectedClientId"
        class="tab-add"
        data-test="add-project"
        :title="$t('tasks.newProject')"
        :aria-label="$t('tasks.newProject')"
        @click="openCreateProject"
      >
        <Plus :size="14" />
        {{ $t('tasks.addProject') }}
      </button>

      <!-- At the end of the project pills: the filter narrows what those pills
           scope, so it belongs on their row. One element throughout — opening
           widens it, so the field grows out of the icon rather than replacing
           it, and closing collapses back onto the same icon. -->
      <div v-if="scopedProjects.length > 0" class="filter-box" :class="{ open: filterShown }">
        <button
          class="filter-toggle"
          data-test="task-filter-open"
          :title="$t('tasks.filter')"
          :aria-label="$t('tasks.filter')"
          @click="openFilter"
        >
          <Search :size="14" />
        </button>
        <!-- no placeholder: a search glyph in a field that just opened under the
             pointer says what it is; the accessible name carries the wording -->
        <input
          v-if="filterShown"
          ref="filterInput"
          v-model="filterQuery"
          type="text"
          data-test="task-filter-input"
          :aria-label="$t('tasks.filter')"
          @keyup.escape="closeFilter"
          @blur="onFilterBlur"
        />
        <button
          v-if="filterShown"
          class="filter-clear"
          data-test="task-filter-close"
          :title="$t('tasks.filterClear')"
          :aria-label="$t('tasks.filterClear')"
          @click="closeFilter"
        >
          <X :size="14" />
        </button>
      </div>
    </div>

    <p v-if="clients.items.length === 0 && !looseProject" class="card muted">
      {{ $t('tasks.createClientFirst') }}
    </p>
    <div v-else-if="scopedProjects.length === 0" class="card stack empty-projects">
      <p class="muted">{{ $t('tasks.noProjects') }}</p>
      <button data-test="empty-add-project" @click="openCreateProject">
        {{ $t('tasks.newProject') }}
      </button>
    </div>
    <p
      v-else-if="filtering && groups.length === 0"
      class="card muted"
      data-test="task-filter-empty"
    >
      {{ $t('tasks.filterNoMatches', { query: filterQuery.trim() }) }}
    </p>
    <p v-else-if="groups.length === 0" class="card muted">{{ $t('tasks.noTasksInView') }}</p>

    <div v-for="g in groups" :key="g.project.id" class="group stack">
      <div v-if="view.selectedProjectId === 'all'" class="group-head">
        <span class="swatch" :style="{ background: g.project.color }" />
        <h2>{{ g.project.name }}</h2>
      </div>

      <ul class="cards">
        <!-- one heading is no information: a lone section renders bare -->
        <template v-for="section in g.sections" :key="section.key">
          <li v-if="g.sections.length > 1" class="date-sep" data-test="open-date-sep">
            {{ section.label }}
          </li>
          <TaskCard
            v-for="row in section.rows"
            :key="row.task.id"
            :task="row.task"
            :issue="taskLinks.linkFor(row.task.id)"
            :tags="tagsOf(row.task)"
            :color="g.project.color"
            :running="isRunning(row.task.id)"
            :any-running="anyRunning"
            :parallel="parallelRunning"
            :total-ms="taskTotalMs(row.task.id)"
            :highlight="view.highlightTaskId === row.task.id"
            :depth="row.depth"
            :child-count="row.childCount"
            :collapsed="view.collapsedGroups.has(row.task.id)"
            :draggable="true"
            :dragging="draggingId === row.task.id"
            :drag-over="dragOverId === row.task.id && dragZone !== 'group'"
            :group-target="dragOverId === row.task.id && dragZone === 'group'"
            @rename="renameTask(row.task, $event)"
            @start="onPlay(row.task.id)"
            @stop="onPlay(row.task.id)"
            @track-alongside="onTrackAlongside"
            @info="openInfo(row.task)"
            @edit-time="openEditTime(row.task)"
            @toggle-done="toggleDone(row.task)"
            @ungroup="ungroupTask(row.task)"
            @dragstart="onDragStart($event, row.task)"
            @dragover="onDragOver($event, row.task)"
            @drop="onDrop(row.task)"
            @dragend="onDragEnd"
            @toggle-collapse="view.toggleGroup(row.task.id)"
          />
        </template>
        <li v-if="g.rows.length === 0 && g.done.length === 0" class="empty-tasks">
          <span class="muted">{{ $t('tasks.noTasksYet') }}</span>
          <button data-test="empty-add-task" @click="openCreateTask(g.project.id)">
            {{ $t('task.new') }}
          </button>
        </li>
      </ul>

      <!-- hidden while filtering: the filter speaks for the open tasks only, and
           a Done list that ignored it would read as a result that matched -->
      <details v-if="g.done.length > 0 && !filtering" class="done-section" data-test="done-section">
        <!-- the summary spans the row so the button can sit at its far end; the
             pill wraps only the disclosure itself, keeping the button outside it -->
        <summary class="done-summary">
          <span class="done-pill">
            <ChevronRight class="chev" :size="16" />
            <span class="done-label">{{ $t('tasks.done') }}</span>
            <span class="done-count">{{ g.done.length }}</span>
          </span>
          <!-- .stop keeps the click off <summary>, .prevent kills the disclosure
               default — without both, opening the page also toggles the accordion -->
          <button
            class="done-open"
            data-test="done-open-page"
            :title="$t('tasks.allDone')"
            :aria-label="$t('tasks.allDone')"
            @click.stop.prevent="router.push(`/done?project=${g.project.id}`)"
          >
            <ArrowRight :size="14" />
          </button>
        </summary>
        <ul class="cards done-list">
          <template v-for="bucket in doneBuckets(g.doneRecent)" :key="bucket.key">
            <li class="date-sep" data-test="done-date-sep">{{ bucket.label }}</li>
            <TaskCard
              v-for="task in bucket.tasks"
              :key="task.id"
              :task="task"
              :issue="taskLinks.linkFor(task.id)"
              :tags="tagsOf(task)"
              :color="g.project.color"
              :running="isRunning(task.id)"
              :any-running="anyRunning"
              :parallel="parallelRunning"
              :total-ms="taskTotalMs(task.id)"
              :highlight="view.highlightTaskId === task.id"
              @rename="renameTask(task, $event)"
              @start="onPlay(task.id)"
              @stop="onPlay(task.id)"
              @track-alongside="onTrackAlongside"
              @info="openInfo(task)"
              @edit-time="openEditTime(task)"
              @toggle-done="toggleDone(task)"
            />
          </template>
        </ul>
        <RouterLink class="done-more" :to="`/done?project=${g.project.id}`" data-test="done-more">
          {{
            g.done.length - g.doneRecent.length > 0
              ? $t('tasks.olderDone', { n: g.done.length - g.doneRecent.length })
              : $t('tasks.allDone')
          }}
          →
        </RouterLink>
      </details>
    </div>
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
      @saved="onTimeSaved"
      @close="editTimeTaskId = null"
    />
    <ConfirmDialog
      v-if="pendingStartId"
      :title="$t('task.reopenTitle')"
      :message="$t('task.reopenBody')"
      :confirm-label="$t('task.reopenConfirm')"
      @confirm="confirmStart"
      @cancel="cancelStart"
    />
  </section>
</template>

<style scoped>
.scopebar-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.empty-projects {
  align-items: flex-start;
}
.empty-tasks {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) 0;
}
.action-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: 34px;
  padding: 0 var(--space-3);
  font-size: 0.85rem;
}
.action-btn.icon-only {
  width: 34px;
  padding: 0;
  justify-content: center;
}
/* Sits at the end of the project pills and borrows their pill geometry. Width
   is the only thing that moves between the two states, so the transition has a
   single property to interpolate and the row's height never shifts. */
/* An action wearing the row's geometry. The dashed outline is what keeps it
   from reading as one more project to select, and it firms up on hover. */
.tab-add {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-4);
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    color 0.12s ease,
    background 0.12s ease;
}
.tab-add:hover {
  border-style: solid;
  border-color: var(--text-muted);
  background: var(--surface);
  color: var(--text);
  filter: none;
}
.filter-box {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: auto;
  width: 30px;
  height: 28px;
  padding: 0 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  overflow: hidden; /* the field is clipped as it grows, rather than spilling */
  transition:
    width 0.24s cubic-bezier(0.2, 0.8, 0.3, 1),
    border-color 0.12s ease;
}
.filter-box:hover {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
}
.filter-box.open {
  width: 190px;
}
.filter-box.open:focus-within {
  border-color: var(--primary);
}
.filter-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.filter-toggle:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.filter-box input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  font-size: 0.82rem;
}
.filter-box input:focus {
  outline: none;
}
.filter-clear {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.filter-clear:hover {
  background: var(--surface-hover);
  color: var(--text);
}
@media (prefers-reduced-motion: reduce) {
  .filter-box {
    transition: none;
  }
}
.tab-name {
  white-space: nowrap;
}
.tab-edit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  margin-left: var(--space-1);
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
}
.tab-edit:hover {
  opacity: 1;
  background: color-mix(in srgb, var(--primary) 18%, transparent);
}

/* The page's title block, not a panel: who you are looking at (badge + name),
   the one number that qualifies it, and what you can do about it (trailing
   actions). It carries no surface, border or radius of its own — it is the
   top-level element, and boxing it would make it look nested inside something.
   Hierarchy comes from type size and whitespace instead. */
.scopebar {
  display: flex;
  /* the actions centre against the whole two-row block rather than hugging the
     title row, which is what keeps the header reading as one object */
  align-items: center;
  gap: var(--space-4);
  /* flush with the cards below; only the breathing room under it is padding */
  padding: 0 0 var(--space-1);
}
.scope-block {
  flex: 1;
  min-width: 0;
  display: grid;
  /* the badge column keeps the stats line indented under the name rather than
     under the badge, so the two rows read as one block */
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-areas: 'dot title' '. stats';
  align-items: center;
  column-gap: var(--space-2);
  row-gap: var(--space-1);
}
/* no entity to stand for (the "no client selected" placeholder): drop the badge
   column entirely, or its column-gap would indent the heading against nothing */
.scope-block.no-dot {
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: 'title' 'stats';
}
.scope-dot {
  grid-area: dot;
}
.scope-title {
  grid-area: title;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.scope-stats {
  grid-area: stats;
}
/* the page title: sized and weighted like one, since no card frames it */
.scopebar .scope {
  margin: 0;
  min-width: 0;
  font-size: 1.35rem;
  font-weight: 650;
  letter-spacing: -0.01em;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scope-link {
  color: inherit;
  text-decoration: none;
}
.scope-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
/* Settings is a rare action, so it stays quiet — but never hidden. A control
   that only appears on hover is undiscoverable and unreachable without a mouse,
   so this one is always drawn, in muted ink beside the name, and only gains
   contrast and a background on hover or focus. */
.scope-edit {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-left: var(--space-1);
  padding: 0;
  border-radius: var(--radius-sm);
}
/* quiet: a real action that should not compete with the page primary one */
.quiet {
  background: transparent;
  border-color: transparent;
  color: var(--text-muted);
}
.quiet:hover {
  background: var(--surface-hover);
  color: var(--text);
  filter: none;
}
.tabs {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin: var(--space-2) 0;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-4);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease,
    border-color 0.12s ease;
}
.tab:hover {
  background: var(--surface-hover);
  color: var(--text);
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
}
.tab.active {
  background: var(--primary-soft);
  color: var(--primary);
  border-color: var(--primary);
  font-weight: 600;
}
.tab .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.add-tab {
  font-size: 1.1rem;
  line-height: 1;
}
.group-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
.group-head h2 {
  margin: 0;
}
.cards {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* a project with done tasks but none active renders an empty <ul>, whose top
   margin would otherwise pad the Done section for no reason */
.cards:empty {
  display: none;
}
/* collapsible "Done" section under the active tasks */
.done-section {
  margin-top: var(--space-2);
}
/* full-width row: holds the pill at the start and the open-page button at the end */
.done-summary {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
  user-select: none;
  list-style: none; /* hide the native disclosure triangle */
}
.done-summary::-webkit-details-marker {
  display: none;
}
/* the pill is only the disclosure control — the button deliberately sits outside it */
.done-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  width: fit-content;
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
  border-radius: 999px;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
/* hover is scoped to the pill itself, not the whole summary row — otherwise
   hovering the open-page button would light up the pill as well */
.done-pill:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.done-summary .chev {
  transition: transform 0.18s ease;
}
.done-section[open] .done-summary .chev {
  transform: rotate(90deg);
}
/* opens the full Done page; pinned to the end of the row, hovers independently */
.done-open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: auto;
  padding: 2px 4px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.done-open:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.done-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.25rem;
  height: 1.25rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0;
}
.done-list {
  margin-top: var(--space-2);
}
.done-more {
  display: inline-block;
  margin: var(--space-2) 0 0 var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 0.85rem;
  text-decoration: none;
}
.done-more:hover {
  background: var(--surface-hover);
  color: var(--text);
}
/* relative-date group heading between done tasks */
.date-sep {
  margin: var(--space-2) 0 0;
  padding-left: var(--space-1);
  font-size: 0.68rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.date-sep:first-child {
  margin-top: 0;
}
@media (prefers-reduced-motion: reduce) {
  .done-summary .chev {
    transition: none;
  }
}
</style>
