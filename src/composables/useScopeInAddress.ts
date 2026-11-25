import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import {
  normalizeScope,
  pickScope,
  scopeFromQuery,
  scopeToQuery,
  type ReportScope,
  type ScopeBox,
} from '@/utils/reportScope'

// the address's names for the three boxes (scopeToQuery writes them)
const SCOPE_PARAMS = ['workspace', 'client', 'project']

/**
 * A page's workspace, client and project filter (ReportScopeBoxes), kept in
 * its address (?workspace=&client=&project=), so Back, reload and a bookmark
 * keep it; none of them means everything. The Reports page and the dashboard.
 * The rest of the address (an open panel) stays as it is.
 */
export function useScopeInAddress() {
  const route = useRoute()
  const router = useRouter()
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  // the boxes list the active ones (load), the address may name any (loadAll)
  const lookupsLoaded = ref(false)
  onMounted(async () => {
    const stores = [workspaces, clients, projects]
    for (const store of stores) void store.load()
    await Promise.all(stores.map((store) => store.loadAll()))
    lookupsLoaded.value = true
  })

  // The address as the data says it must be (a project's own client wins). An
  // id the data does not know counts as "All" once the stores have loaded;
  // before that it is kept, or a cold load of a bookmark would lose it.
  const scope = computed<ReportScope>(() => {
    const s = normalizeScope(scopeFromQuery(route.query), projects.lookup, clients.lookup)
    const known = (id: string | null, lookup: Map<string, unknown>) =>
      id !== null && (!lookupsLoaded.value || lookup.has(id)) ? id : null
    return {
      workspaceId: known(s.workspaceId, workspaces.lookup),
      clientId: known(s.clientId, clients.lookup),
      projectId: known(s.projectId, projects.lookup),
    }
  })

  function pick(box: ScopeBox, id: string): void {
    const next = pickScope(scope.value, box, id, projects.lookup, clients.lookup)
    const rest = Object.fromEntries(
      Object.entries(route.query).filter(([key]) => !SCOPE_PARAMS.includes(key)),
    )
    void router.push({ path: route.path, query: { ...rest, ...scopeToQuery(next) } })
  }

  return { scope, pick }
}
