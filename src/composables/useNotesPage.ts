import { computed, onMounted, ref, watch, type Ref } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useI18n } from 'vue-i18n'
import type { Note } from '@/domain/notes'
import { isDefaultProject } from '@/domain/defaultProject'
import { useNotesStore } from '@/stores/notes'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { noteMatches } from '@/notes/search'

/**
 * What the notes page shows: the notes of the workspace the sidebar has
 * selected (every workspace when none is), narrowed by the search and by a
 * client or a project. Which clients and projects it offers follows the same
 * workspace.
 */
export function useNotesPage(options: { inAddress?: boolean } = {}) {
  const { t } = useI18n()
  const notes = useNotesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const workspaces = useWorkspacesStore()
  const view = useViewStore()

  const { query, clientId, projectId, pickPlace, clearPlace } = options.inAddress
    ? filtersInAddress()
    : filtersInMemory()
  // a client or project of another workspace is no longer on offer
  watch(() => view.selectedWorkspaceId, clearPlace)

  // the projects must be read before a client's notes can include its projects'
  onMounted(() =>
    Promise.all([
      notes.load(),
      projects.load(),
      projects.loadAll(),
      clients.load(),
      clients.loadAll(),
      workspaces.load(),
    ]),
  )

  const inWorkspace = (w: { workspaceId: string }) =>
    view.selectedWorkspaceId === null || w.workspaceId === view.selectedWorkspaceId

  const clientOptions = computed(() => clients.items.filter(inWorkspace))
  const projectOptions = computed(() =>
    projects.items.filter((p) => !p.archived && !isDefaultProject(p) && inWorkspace(p)),
  )
  /** Where a note made now goes when it has no client or project. */
  const defaultWorkspaceId = computed(
    () => view.selectedWorkspaceId ?? workspaces.items[0]?.id ?? '',
  )

  const scoped = computed(() => notes.items.filter(inWorkspace))
  const visible = computed(() => {
    const place: Note[] = projectId.value
      ? notes.forProject(projectId.value)
      : clientId.value
        ? notes.forClient(clientId.value)
        : scoped.value
    return place.filter((n) => inWorkspace(n) && noteMatches(n, query.value))
  })

  /** The project's name, else the client's: where the note hangs, as a card says it. */
  function contextOf(note: Note): string {
    if (note.projectId) {
      return projects.lookup.get(note.projectId)?.name ?? t('common.unnamedProject')
    }
    if (note.clientId) return clients.lookup.get(note.clientId)?.name ?? t('common.unnamedClient')
    return ''
  }

  return {
    query,
    clientId,
    projectId,
    pickPlace,
    clientOptions,
    projectOptions,
    defaultWorkspaceId,
    scoped,
    visible,
    contextOf,
  }
}

interface NotesFilters {
  query: Ref<string>
  clientId: Ref<string>
  projectId: Ref<string>
  /** A client or a project, or neither, in one step. */
  pickPlace: (place: { clientId: string | null; projectId: string | null }) => void
  clearPlace: () => void
}

/** The side panel's filters: its own, as the page under it owns the address. */
function filtersInMemory(): NotesFilters {
  const query = ref('')
  const clientId = ref('')
  const projectId = ref('')
  // one place at a time, the one chosen last
  watch(clientId, (id) => id !== '' && (projectId.value = ''))
  watch(projectId, (id) => id !== '' && (clientId.value = ''))
  const pickPlace: NotesFilters['pickPlace'] = (place) => {
    clientId.value = place.clientId ?? ''
    projectId.value = place.projectId ?? ''
  }
  const clearPlace = () => pickPlace({ clientId: null, projectId: null })
  return { query, clientId, projectId, pickPlace, clearPlace }
}

/**
 * The notes page's filters in its address (`?client=` or `?project=`, `?q=`):
 * a place picked is a history step, for Back; the search replaces the entry,
 * not a step per letter.
 */
function filtersInAddress(): NotesFilters {
  const route = useRoute()
  const router = useRouter()
  const read = (key: string): string => {
    const raw = route.query[key]
    return (Array.isArray(raw) ? raw[0] : raw) ?? ''
  }
  function write(change: Record<string, string>, how: 'push' | 'replace'): void {
    if (Object.entries(change).every(([key, value]) => read(key) === value)) return
    const query: LocationQueryRaw = { ...route.query, ...change }
    for (const key of Object.keys(change)) if (!query[key]) delete query[key]
    void router[how]({ path: route.path, query, hash: route.hash })
  }
  // one place at a time, the one chosen last
  const clientId = computed({
    get: () => read('client'),
    set: (id: string) => write({ client: id, project: id ? '' : read('project') }, 'push'),
  })
  const projectId = computed({
    get: () => read('project'),
    set: (id: string) => write({ project: id, client: id ? '' : read('client') }, 'push'),
  })
  // the field's own, read from the address once: a value coming back from the
  // router a moment later would overwrite letters typed meanwhile
  const query = ref(read('q'))
  watch(query, (text) => write({ q: text }, 'replace'))
  const pickPlace: NotesFilters['pickPlace'] = (place) =>
    write({ client: place.clientId ?? '', project: place.projectId ?? '' }, 'push')
  const clearPlace = () => write({ client: '', project: '' }, 'replace')
  return { query, clientId, projectId, pickPlace, clearPlace }
}
