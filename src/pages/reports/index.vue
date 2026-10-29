<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ReportsOverview from '@/components/reports/ReportsOverview.vue'
import { useReportScopeSync } from '@/composables/useReportScopeSync'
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

// What the page adds up lives in the address (?workspace=&client=&project=),
// so Back, reload and a bookmark keep it; none of them means everything.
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

// the app's current client and project follow the report
useReportScopeSync(() => scope.value)

function onPick(box: ScopeBox, id: string) {
  const next = pickScope(scope.value, box, id, projects.lookup, clients.lookup)
  void router.push({ path: '/reports', query: scopeToQuery(next) })
}
</script>

<template>
  <ReportsOverview :scope="scope" @pick="onPick" />
</template>
