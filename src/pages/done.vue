<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { useSettingsStore } from '@/stores/settings'
import { useWorkspacesStore } from '@/stores/workspaces'
import { doneDate, paginate, sortDoneTasks } from '@/utils/doneTasks'
import { formatDate } from '@/utils/datetime'
import { useFormat } from '@/composables/useFormat'
import { CheckCheck } from '@lucide/vue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import type { Task } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

const PAGE_SIZE = 50

const route = useRoute()
const router = useRouter()
const tasks = useTasksStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const view = useViewStore()
const settings = useSettingsStore()
const workspaces = useWorkspacesStore()
const { t } = useI18n()
const fmt = useFormat()

onMounted(async () => {
  // `.items` (the filter dropdowns) comes from load(); `.lookup` (id resolution,
  // archived included) comes from loadAll(). Both are needed here.
  await Promise.all([
    workspaces.loadAll(),
    projects.load(),
    projects.loadAll(),
    clients.load(),
    clients.loadAll(),
    tasks.loadAll(),
  ])
  await tasks.loadTotals() // fills totals + lastWorked
})

const queryString = (key: string): string | null => {
  const v = route.query[key]
  return typeof v === 'string' ? v : null
}

// 'all' is an explicit "no filter". An absent param instead falls back to the
// sidebar scope, so arriving from the task list keeps the current context.
const projectId = computed(() => {
  const q = queryString('project')
  if (q === 'all') return ''
  if (q) return q
  return view.selectedProjectId !== 'all' ? view.selectedProjectId : ''
})

const clientId = computed(() => {
  const q = queryString('client')
  if (q === 'all') return ''
  if (q) return q
  // a link carrying only a project must not inherit an unrelated sidebar client
  const fromProject = queryString('project')
  if (fromProject && fromProject !== 'all') {
    return projects.lookup.get(fromProject)?.clientId ?? ''
  }
  return view.selectedClientId ?? ''
})

// Scoping (which done tasks are in range) must include archived projects: an
// archive view that silently drops archived work defeats its purpose. So it
// is built from `projects.lookup` (loadAll(), every project) rather than
// `projects.items` (load(), active only).
const workspaceProjects = computed(() =>
  [...projects.lookup.values()].filter((p) => p.workspaceId === view.selectedWorkspaceId),
)

const scopedProjectIds = computed(() => {
  let list = workspaceProjects.value
  if (clientId.value) list = list.filter((p) => p.clientId === clientId.value)
  if (projectId.value) list = list.filter((p) => p.id === projectId.value)
  return new Set(list.map((p) => p.id))
})

const allDone = computed(() =>
  sortDoneTasks(
    [...tasks.lookup.values()].filter(
      (task) => task.done && scopedProjectIds.value.has(task.projectId),
    ),
    tasks.lastWorked,
  ),
)

const pageData = computed(() =>
  paginate(allDone.value, Number(queryString('page') ?? 1), PAGE_SIZE),
)

const totalFor = (task: Task) => fmt.duration((tasks.totals.get(task.id) ?? 0) * 1000)
const dateFor = (task: Task) =>
  formatDate(doneDate(task, tasks.lastWorked), settings.dateFormat, settings.locale)

// the Project column shows whenever no single project is selected; once the
// filter narrows to one, every row would just repeat that same name
const showProjectColumn = computed(() => !projectId.value)

const projectNameFor = (task: Task) => projects.lookup.get(task.projectId)?.name ?? ''

const openTask = (task: Task) => router.push(`/task/${task.id}/edit`)

// Dropdown *options* stay active-only: archived clients and projects aren't
// meant to be picked from the filter UI, just reachable via an explicit id.
const activeWorkspaceProjects = computed(() =>
  projects.items.filter((p) => p.workspaceId === view.selectedWorkspaceId),
)

const projectOptions = computed(() =>
  clientId.value
    ? activeWorkspaceProjects.value.filter((p) => p.clientId === clientId.value)
    : activeWorkspaceProjects.value,
)

// bounded to the current workspace, like the rows are: offering a client from
// another workspace would only ever yield an empty table
const clientOptions = computed(() =>
  clients.items.filter((c) => c.workspaceId === view.selectedWorkspaceId),
)

// Location trail: workspace › Done tasks. Scope is chosen with the selects
// below, so the breadcrumb states where you are rather than what is filtered.
const crumbs = computed(() => {
  const ws = view.selectedWorkspaceId ? workspaces.lookup.get(view.selectedWorkspaceId) : null
  const here = { label: t('tasks.donePageTitle') }
  return ws ? [{ label: ws.name, to: '/' }, here] : [here]
})

useBreadcrumbs(crumbs)

// each filter and page is a history step, so Back returns to the one before;
// every filter change drops `page`, so the user never lands on a page that no
// longer exists for the narrowed result set
function onClientChange(value: string) {
  void router.push({ query: { ...route.query, client: value, project: 'all', page: undefined } })
}
function onProjectChange(value: string) {
  // pin the currently resolved client explicitly: `clientId` above derives the
  // client from the project in the query, and once `project` is 'all' there is
  // nothing to derive from, so the client would fall back to the sidebar's.
  void router.push({
    query: { ...route.query, client: clientId.value || 'all', project: value, page: undefined },
  })
}
const pageEl = ref<HTMLElement | null>(null)

function goPage(page: number) {
  void router.push({ query: { ...route.query, page: String(page) } })
  // paging swaps the rows under the pager, which sits at the bottom; without
  // this you land mid-list looking at row 30 of the new page. `.page-scroll` in
  // App.vue is the scroller rather than the window, so scrollIntoView is used:
  // it resolves whichever ancestor actually scrolls. Optional call because
  // jsdom does not implement it.
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  pageEl.value?.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
}

// drives the empty state's recovery action: with no filter narrowing the view,
// "nothing here" is the whole truth and there is nothing to reset
const filtered = computed(() => !!clientId.value || !!projectId.value)

function clearFilters() {
  void router.push({ query: { ...route.query, client: 'all', project: 'all', page: undefined } })
}
</script>

<template>
  <section ref="pageEl" class="page stack">
    <h1>{{ $t('tasks.donePageTitle') }}</h1>

    <div class="panel">
      <div class="panel-toolbar">
        <label class="row">
          {{ $t('report.client') }}
          <select
            data-test="done-client"
            :value="clientId || 'all'"
            @change="onClientChange(($event.target as HTMLSelectElement).value)"
          >
            <option value="all">{{ $t('report.allClients') }}</option>
            <option v-for="c in clientOptions" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <label class="row">
          {{ $t('report.project') }}
          <select
            data-test="done-project"
            :value="projectId || 'all'"
            @change="onProjectChange(($event.target as HTMLSelectElement).value)"
          >
            <option value="all">{{ $t('tasks.allProjects') }}</option>
            <option v-for="p in projectOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </label>
      </div>

      <!-- horizontal scroll rather than a broken layout when the panel is narrow -->
      <div v-if="pageData.total > 0" class="table-scroll">
        <table class="done-table">
          <thead>
            <tr>
              <th>{{ $t('report.task') }}</th>
              <th v-if="showProjectColumn" class="ctx">{{ $t('report.project') }}</th>
              <th class="num">{{ $t('report.worked') }}</th>
              <th class="num date">{{ $t('tasks.done') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="task in pageData.items"
              :key="task.id"
              data-test="done-row"
              @click="openTask(task)"
            >
              <td>
                <BaseButton
                  variant="plain"
                  class="title-btn"
                  data-test="done-title"
                  @click.stop="openTask(task)"
                >
                  {{ task.title }}
                </BaseButton>
              </td>
              <td v-if="showProjectColumn" class="ctx" data-test="done-project-cell">
                {{ projectNameFor(task) }}
              </td>
              <td class="num">{{ totalFor(task) }}</td>
              <td class="num date">{{ dateFor(task) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else class="empty" data-test="done-empty">
        <CheckCheck :size="28" class="empty-icon" aria-hidden="true" />
        <p class="muted">{{ $t('tasks.doneEmpty') }}</p>
        <!-- only offer the reset when a filter is actually narrowing the view -->
        <BaseButton v-if="filtered" data-test="done-clear" @click="clearFilters">
          {{ $t('tasks.allDone') }}
        </BaseButton>
      </div>

      <nav v-if="pageData.total > 0" class="pager" data-test="done-pager">
        <BaseButton
          data-test="done-prev"
          :disabled="pageData.page <= 1"
          @click="goPage(pageData.page - 1)"
        >
          ‹ {{ $t('tasks.donePrev') }}
        </BaseButton>
        <span class="muted" data-test="done-position">
          {{
            $t('tasks.donePosition', {
              page: pageData.page,
              pageCount: pageData.pageCount,
              total: pageData.total,
            })
          }}
        </span>
        <BaseButton
          data-test="done-next"
          :disabled="pageData.page >= pageData.pageCount"
          @click="goPage(pageData.page + 1)"
        >
          {{ $t('tasks.doneNext') }} ›
        </BaseButton>
      </nav>
    </div>
  </section>
</template>

<style scoped>
/* One bordered surface holding toolbar, table and pager. The app's visual
   language is flat with borders (see .card in tokens.css), so this separates
   the list from the page without introducing a shadow scale. */
.panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden; /* clips the table's corners against the panel radius */
}
.panel-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border);
}
/* the table can outgrow a narrow panel; scroll it rather than break the layout */
.table-scroll {
  overflow-x: auto;
}
.done-table {
  width: 100%;
  border-collapse: collapse;
}
.done-table th,
.done-table td {
  text-align: left;
  padding: var(--space-3) var(--space-2);
  border-bottom: 1px solid var(--border);
}
/* outer cells line up with the toolbar's padding */
.done-table th:first-child,
.done-table td:first-child {
  padding-left: var(--space-4);
}
.done-table th:last-child,
.done-table td:last-child {
  padding-right: var(--space-4);
}
.done-table thead th {
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
  font-weight: 600;
}
/* the panel border already closes the list; a trailing divider doubles it */
.done-table tbody tr:last-child td {
  border-bottom: none;
}
.done-table .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.done-table tbody tr {
  cursor: pointer;
}
.done-table tbody tr:hover {
  background: var(--surface-hover);
}
.done-table .ctx {
  color: var(--text-muted);
}
.done-table .date {
  font-size: 0.85rem;
}
/* the row carries the mouse affordance; this button carries the keyboard one */
.title-btn {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.title-btn:hover {
  text-decoration: underline;
}
/* the row is the mouse target, so the button needs its own visible focus ring */
.title-btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: 2px;
}
@media (max-width: 720px) {
  .done-table .ctx,
  .done-table .date {
    display: none;
  }
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-8) var(--space-4);
  text-align: center;
}
.empty p {
  margin: 0;
}
.empty-icon {
  color: var(--text-muted);
  opacity: 0.6;
}
.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border);
}
.pager button {
  flex: 0 0 auto;
  white-space: nowrap; /* "‹ Zurück" broke onto two lines on a phone */
}
.pager button:disabled {
  opacity: 0.5;
  cursor: default;
}
.pager > span {
  min-width: 0;
  text-align: center;
}
@media (max-width: 640px) {
  .pager {
    gap: var(--space-2);
  }
  .pager button {
    min-height: 44px;
  }
}
</style>
