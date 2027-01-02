import { nextTick, ref } from 'vue'
import type { Place, Places } from '@/domain/place'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { pickPresetColor } from '@/utils/colors'

/** What is being named: a client, a project without one, or a project of the chosen client. */
export type PlaceDraft = 'client' | 'loose' | 'project'

/**
 * "＋ New client" and "＋ New project" in the place picker: the box becomes a
 * field for the name, Enter makes it and picks it. One draft at a time.
 */
export function usePlaceDraft(
  places: Places,
  place: () => Place,
  on: { pick: (place: Place) => void; focusField: () => void; projectMade: () => void },
) {
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const draft = ref<PlaceDraft | null>(null)
  const newName = ref('')

  function start(kind: PlaceDraft): void {
    draft.value = kind
    newName.value = ''
    void nextTick(on.focusField)
  }
  /**
   * Closes the `kind` draft, and only that one: its field blurs as it leaves
   * the page, which a new client's does exactly when its first project's
   * draft opens.
   */
  function cancel(kind: PlaceDraft): void {
    if (draft.value !== kind) return
    draft.value = null
    newName.value = ''
  }

  async function makeClient(name: string): Promise<void> {
    const { workspaceId } = place()
    const workspace = places.workspaces.find((w) => w.id === workspaceId)
    const made = await clients.create({
      name,
      color: pickPresetColor(places.clients.length),
      workspaceId,
      currency: workspace?.currency ?? 'EUR',
    })
    if (made) on.pick({ workspaceId, clientId: made.id, projectId: null })
    // a new client has no projects yet: straight on to its first
    start('project')
  }
  async function makeProject(name: string, clientId: string | null): Promise<void> {
    const { workspaceId } = place()
    const made = await projects.create({
      name,
      color: pickPresetColor(places.projects.length),
      clientId,
      workspaceId,
    })
    if (draft.value) cancel(draft.value)
    if (!made) return
    on.pick({ workspaceId, clientId, projectId: made.id })
    await nextTick()
    on.projectMade()
  }

  async function confirm(): Promise<void> {
    const kind = draft.value
    const name = newName.value.trim()
    if (!kind || !name) return
    try {
      if (kind === 'client') await makeClient(name)
      else await makeProject(name, kind === 'loose' ? null : place().clientId)
    } catch {
      cancel(kind) // the store holds the error, and ToastHost shows it
    }
  }

  return { draft, newName, start, cancel, confirm }
}
