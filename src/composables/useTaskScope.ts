import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useDataLoading } from '@/composables/useDataLoading'
import { entityGlyph } from '@/utils/glyph'
import { isDefaultProject } from '@/domain/defaultProject'

/**
 * What the tasks page is scoped to: the selected client and its projects, or
 * a single loose (client-less) project, and how its header names it.
 */
export function useTaskScope() {
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const view = useViewStore()
  const loading = useDataLoading()
  const { t } = useI18n()

  const selectedClient = computed(() => {
    const id = view.selectedClientId
    if (!id) return null
    return clients.items.find((c) => c.id === id) ?? clients.lookup.get(id) ?? null
  })

  // Resolved from `projects.items`, not `projects.lookup`: `items` is what
  // `projects.create()` refreshes, so a project created while the page is open
  // (the sidebar "+project" routes to `/`, a no-op when already there) resolves
  // without a remount. `lookup` is filled only by `loadAll()`, which runs on mount.
  const looseProject = computed(() => {
    const id = view.selectedLooseProjectId
    if (!id) return null
    return projects.items.find((p) => p.id === id) ?? null
  })

  // projects of the selected client, its tasks without a project first; or
  // the single selected loose project
  const scopedProjects = computed(() => {
    if (view.selectedClientId) {
      const own = projects.items.filter((p) => p.clientId === view.selectedClientId)
      return [...own.filter(isDefaultProject), ...own.filter((p) => !isDefaultProject(p))]
    }
    return looseProject.value ? [looseProject.value] : []
  })

  // "No project" alone has no pill of its own (ProjectTabs): picked while a
  // real project still stood beside it, it would now filter with nothing on
  // screen to say so, so the view goes back to all
  watch(scopedProjects, (scoped) => {
    const only = scoped.length === 1 ? scoped[0] : null
    if (only && isDefaultProject(only) && view.selectedProjectId === only.id) {
      view.selectProject('all')
    }
  })

  // then narrowed by the project filter
  const visibleProjects = computed(() =>
    view.selectedProjectId === 'all'
      ? scopedProjects.value
      : scopedProjects.value.filter((p) => p.id === view.selectedProjectId),
  )

  const scopeLabel = computed(() => {
    if (!view.selectedClientId) return null
    return selectedClient.value?.name ?? t('common.unnamedClient')
  })

  /** Nothing to track on yet: no client and no project at all. */
  const nothingYet = computed(() => clients.items.length === 0 && projects.items.length === 0)

  // the heading: client name, or the loose project's name labelled as a
  // workspace project, or — once the clients are there — an invitation to
  // pick one, or to start with a first project
  const scopeHeading = computed(() => {
    if (scopeLabel.value) return scopeLabel.value
    if (looseProject.value) return looseProject.value.name
    if (loading.clients.value) return t('common.loading')
    return nothingYet.value ? t('tasks.getStarted') : t('tasks.nothingSelected')
  })

  // identity badge for the current scope, so the header names its client the
  // same way the sidebar row does: same colour, same glyph. Null for the
  // no-scope placeholder, which has no entity to stand for.
  const scopeDot = computed(() => {
    const c = selectedClient.value
    if (c) return { color: c.color, glyph: entityGlyph(c.name, c.icon) }
    const p = looseProject.value
    if (p) return { color: p.color, glyph: entityGlyph(p.name) }
    return null
  })

  return {
    selectedClient,
    looseProject,
    scopedProjects,
    visibleProjects,
    scopeLabel,
    scopeHeading,
    nothingYet,
    scopeDot,
  }
}
