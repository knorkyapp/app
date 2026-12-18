import { computed, onMounted, ref, watch } from 'vue'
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
export function useNotesPage() {
  const { t } = useI18n()
  const notes = useNotesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const workspaces = useWorkspacesStore()
  const view = useViewStore()

  const query = ref('')
  const clientId = ref('')
  const projectId = ref('')
  // one place at a time, the one chosen last
  watch(clientId, (id) => id !== '' && (projectId.value = ''))
  watch(projectId, (id) => id !== '' && (clientId.value = ''))
  // a client or project of another workspace is no longer on offer
  watch(
    () => view.selectedWorkspaceId,
    () => {
      clientId.value = ''
      projectId.value = ''
    },
  )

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
  /** The search skips the text of these, so the page says so. */
  const hasEncrypted = computed(() => scoped.value.some((n) => n.type === 'encrypted'))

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
    clientOptions,
    projectOptions,
    defaultWorkspaceId,
    scoped,
    visible,
    hasEncrypted,
    contextOf,
  }
}
