import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import type { Place, Places } from '@/domain/place'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useToastsStore } from '@/stores/toasts'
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
  on: { pick: (place: Place) => void; projectMade: () => void },
) {
  const { t } = useI18n()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const toasts = useToastsStore()
  const draft = ref<PlaceDraft | null>(null)
  const newName = ref('')
  // Counts the drafts opened and closed: what was made for one that is gone
  // (another workspace was chosen meanwhile) must not be picked any more.
  let turn = 0
  let makingIn: number | null = null

  function start(kind: PlaceDraft): void {
    turn++
    draft.value = kind
    newName.value = ''
  }
  /**
   * Closes the `kind` draft, and only that one: its field blurs as it leaves
   * the page, which a new client's does exactly when its first project's
   * draft opens.
   */
  function cancel(kind: PlaceDraft): void {
    if (draft.value !== kind) return
    turn++
    draft.value = null
    newName.value = ''
  }

  function makeClient(name: string, workspaceId: string) {
    const workspace = places.workspaces.find((w) => w.id === workspaceId)
    return clients.create({
      name,
      color: pickPresetColor(places.clients.length),
      workspaceId,
      currency: workspace?.currency ?? 'EUR',
    })
  }
  function makeProject(name: string, workspaceId: string, clientId: string | null) {
    const color = pickPresetColor(places.projects.length)
    return projects.create({ name, color, clientId, workspaceId })
  }

  async function confirm(): Promise<void> {
    const kind = draft.value
    const name = newName.value.trim()
    if (!kind || !name || makingIn === turn) return
    const mine = turn
    makingIn = mine
    const { workspaceId } = place()
    const clientId = kind === 'project' ? place().clientId : null
    try {
      if (kind === 'client') {
        const made = await makeClient(name, workspaceId)
        if (turn !== mine) return
        on.pick({ workspaceId, clientId: made.id, projectId: null })
        start('project') // a new client has no projects yet: straight on to its first
        return
      }
      const made = await makeProject(name, workspaceId, clientId)
      if (turn !== mine) return
      cancel(kind)
      on.pick({ workspaceId, clientId, projectId: made.id })
      await nextTick()
      on.projectMade()
    } catch (e) {
      // the name stays, to try again; the plan's upgrade window says its own
      if (isPlanLimitError(e)) return
      const error = e instanceof Error ? e.message : String(e)
      toasts.show({ message: t('place.createFailed', { name, error }) })
    } finally {
      if (makingIn === mine) makingIn = null
    }
  }

  return { draft, newName, start, cancel, confirm }
}
