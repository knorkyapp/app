import { computed } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useProjectsStore } from '@/stores/projects'

/**
 * The history page's range and filters, kept in its address
 * (`?from=&to=&client=&project=`), so a reload or a bookmark keeps them. A
 * client or project picked is a history step, for Back; a date replaces the
 * entry, as a date field changes with every digit typed. With none in the
 * address: the given range, every client and project.
 */
export function useHistoryFilters(defaults: { from: () => string; to: () => string }) {
  const route = useRoute()
  const router = useRouter()
  const projects = useProjectsStore()

  const read = (key: string): string => {
    const raw = route.query[key]
    return (Array.isArray(raw) ? raw[0] : raw) ?? ''
  }
  function write(change: LocationQueryRaw, how: 'push' | 'replace'): void {
    const query = { ...route.query, ...change }
    for (const key of Object.keys(change)) if (!query[key]) delete query[key]
    void router[how]({ path: route.path, query, hash: route.hash })
  }

  const fromDate = computed({
    get: () => read('from') || defaults.from(),
    set: (value: string) => write({ from: value === defaults.from() ? '' : value }, 'replace'),
  })
  const toDate = computed({
    get: () => read('to') || defaults.to(),
    set: (value: string) => write({ to: value === defaults.to() ? '' : value }, 'replace'),
  })
  const projectId = computed({
    get: () => read('project'),
    set: (value: string) => write({ project: value }, 'push'),
  })
  const clientId = computed({
    get: () => read('client'),
    // a project of another client would filter everything away: it goes, in the same step
    set: (value: string) => {
      const project = projects.lookup.get(projectId.value)
      const keep = value === '' || project?.clientId === value
      write({ client: value, project: keep ? projectId.value : '' }, 'push')
    },
  })

  return { fromDate, toDate, clientId, projectId }
}
