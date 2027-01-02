import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PillOption } from '@/components/SelectPill.vue'
import {
  firstOfClient,
  firstOfWorkspace,
  placeOfProject,
  projectsAt,
  type Place,
  type Places,
} from '@/domain/place'
import { isDefaultProject } from '@/domain/defaultProject'

/** The choice of nothing in particular: "All" in a filter, "No …" elsewhere. */
const NONE = ''
export const NEW_CLIENT = '__new_client__'
export const NEW_PROJECT = '__new_project__'

export interface PlacePickerProps extends Places {
  modelValue: Place
  /** Prefix of the boxes' test ids and field names. */
  name: string
  /** A filter: every box offers "All", and nothing can be made here. */
  filter?: boolean
  /** The workspace alone is a place too, as for a note. */
  optional?: boolean
  /** A pick goes on to the first project below it, as for a new task. */
  suggest?: boolean
  /** The workspace is chosen elsewhere. */
  hideWorkspace?: boolean
}

type Named = { id: string; name: string; color: string }

/** What the place picker's three boxes show and offer, and the place each pick leads to. */
export function usePlaceOptions(props: PlacePickerProps) {
  const { t } = useI18n()

  /** The place with a project's own client and workspace filled in. */
  const place = computed<Place>(() => {
    const { modelValue: value } = props
    const project = props.projects.find((p) => p.id === value.projectId)
    if (!project) return value
    // a workspace chosen elsewhere may be all of them, and stays so
    const workspaceId = props.hideWorkspace ? value.workspaceId : project.workspaceId
    return { workspaceId, clientId: project.clientId, projectId: project.id }
  })
  /** What the second box holds: the client, or the project without one. */
  const ownerId = computed(() => place.value.clientId ?? place.value.projectId ?? NONE)

  const option =
    (group?: string) =>
    (e: Named): PillOption => ({ id: e.id, label: e.name, color: e.color, group })

  const workspaceOptions = computed<PillOption[]>(() => [
    ...(props.filter ? [{ id: NONE, label: t('reports.allWorkspaces') }] : []),
    ...props.workspaces.map(option()),
  ])

  // a filter over every workspace offers the clients and projects of them all
  const here = (e: { workspaceId: string }) =>
    place.value.workspaceId === NONE ? !!props.filter : e.workspaceId === place.value.workspaceId

  const ownerOptions = computed<PillOption[]>(() => {
    const none = props.filter ? t('place.all') : props.optional ? t('place.none') : null
    return [
      ...(none ? [{ id: NONE, label: none }] : []),
      ...props.clients.filter(here).map(option(t('place.clients'))),
      ...props.projects
        .filter((p) => p.clientId === null && here(p))
        .map(option(t('place.projects'))),
      ...(props.filter
        ? []
        : [
            { id: NEW_CLIENT, label: t('task.newClient') },
            { id: NEW_PROJECT, label: t('task.newProject') },
          ]),
    ]
  })

  /** The chosen client's projects; the box is there only with a client. */
  const projectOptions = computed<PillOption[]>(() => {
    // a filter tells "all of the client" from the tasks without a project
    const noProject = props.projects.filter(
      (p) => props.filter && p.clientId === place.value.clientId && isDefaultProject(p),
    )
    return [
      { id: NONE, label: props.filter ? t('reports.allProjects') : t('task.noProject') },
      ...noProject.map((p) => ({ id: p.id, label: t('task.noProject') })),
      ...projectsAt(place.value, props.projects).map(option()),
      ...(props.filter ? [] : [{ id: NEW_PROJECT, label: t('task.newProject') }]),
    ]
  })
  const projectId = computed(() => {
    const id = place.value.projectId ?? NONE
    return projectOptions.value.some((o) => o.id === id) ? id : NONE
  })

  function inWorkspace(workspaceId: string): Place {
    if (props.suggest) return firstOfWorkspace(workspaceId, props)
    return { workspaceId, clientId: null, projectId: null }
  }
  function ofOwner(id: string): Place {
    const client = props.clients.find((c) => c.id === id)
    if (client && props.suggest) return firstOfClient(client, props.projects)
    if (client) return { workspaceId: client.workspaceId, clientId: client.id, projectId: null }
    return (
      placeOfProject(id, props) ?? {
        workspaceId: place.value.workspaceId,
        clientId: null,
        projectId: null,
      }
    )
  }
  function onProject(id: string): Place {
    return { ...place.value, projectId: id === NONE ? null : id }
  }

  return {
    place,
    ownerId,
    projectId,
    workspaceOptions,
    ownerOptions,
    projectOptions,
    inWorkspace,
    ofOwner,
    onProject,
  }
}
