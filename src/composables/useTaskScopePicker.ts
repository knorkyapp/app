import { computed, nextTick, ref, useTemplateRef, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Client, Project, Workspace } from '@/domain/types'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { pickPresetColor } from '@/utils/colors'
import {
  clientOfDefaultProject,
  defaultProjectId,
  isDefaultProject,
  isDefaultProjectId,
} from '@/domain/defaultProject'
import type { PillOption } from '@/components/SelectPill.vue'

// pseudo-id for the "no client" bucket, which hosts client-less (loose) projects
export const NO_CLIENT_ID = '__none__'
// sentinel option-ids intercepted below to flip a pill into an inline "new name" input
const NEW_CLIENT = '__new_client__'
const NEW_PROJECT = '__new_project__'

export interface TaskScopeInput {
  clients: Client[]
  projects: Project[]
  workspaces: Workspace[]
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
}

/**
 * The new-task dialog's workspace › client › project cascade, with the inline
 * "＋ new client" / "＋ new project" drafts. `focusAfterProject` is where the
 * caret goes once a project was created inline: the task title.
 */
export function useTaskScopePicker(props: TaskScopeInput, focusAfterProject: () => void) {
  const { t } = useI18n()
  const clientsStore = useClientsStore()
  const projectsStore = useProjectsStore()

  const presetProject = props.projects.find((p) => p.id === props.presetProjectId)
  /**
   * Opened from a project without a client: the task stays among those
   * projects, so the client pill — "No client", with "＋ new client" — has
   * nothing to offer and is not shown.
   */
  const clientHidden = presetProject !== undefined && presetProject.clientId == null
  /** The preset client, or the one the preset project (made yet or not) belongs to. */
  const presetClientId =
    props.presetClientId ??
    presetProject?.clientId ??
    (props.presetProjectId && isDefaultProjectId(props.presetProjectId)
      ? clientOfDefaultProject(props.presetProjectId)
      : undefined)

  const workspaceOptions = computed<PillOption[]>(() =>
    props.workspaces.map((w) => ({ id: w.id, label: w.name, color: w.color })),
  )

  const initialWorkspace = (() => {
    const presetClient = props.clients.find((c) => c.id === presetClientId)
    if (presetClient && !clientHidden) return presetClient.workspaceId
    if (presetProject) return presetProject.workspaceId
    if (props.presetWorkspaceId) return props.presetWorkspaceId
    return props.workspaces[0]?.id ?? ''
  })()
  const workspaceId = ref(initialWorkspace)

  function projectsOf(bucketId: string): Project[] {
    if (bucketId === NO_CLIENT_ID) {
      return props.projects.filter((p) => p.clientId == null && p.workspaceId === workspaceId.value)
    }
    return props.projects.filter((p) => p.clientId === bucketId && !isDefaultProject(p))
  }

  /**
   * Where a task can go: for a client, "no project" first — its no-project
   * project, by the id it has or will have once the task makes it
   * (useCreateTask) — then its projects.
   */
  function targetsOf(bucketId: string): PillOption[] {
    const projects = projectsOf(bucketId).map((p) => ({ id: p.id, label: p.name, color: p.color }))
    if (bucketId === NO_CLIENT_ID || !bucketId) return projects
    return [{ id: defaultProjectId(bucketId), label: t('task.noProject') }, ...projects]
  }

  /** A client's first project, or "no project" when it has none. */
  function firstTargetOf(bucketId: string): string {
    const projects = projectsOf(bucketId)
    if (projects.length > 0 || bucketId === NO_CLIENT_ID) return projects[0]?.id ?? ''
    return targetsOf(bucketId)[0]?.id ?? ''
  }

  // every client in the workspace can host a new task (inline-create can always
  // add a project to it); "no client" hosts loose projects and always appears,
  // followed by the "＋ new client" action
  const clientOptions = computed<PillOption[]>(() => {
    const opts: PillOption[] = props.clients
      .filter((c) => c.workspaceId === workspaceId.value)
      .map((c) => ({ id: c.id, label: c.name, color: c.color }))
    opts.push({ id: NO_CLIENT_ID, label: t('task.noClient') })
    opts.push({ id: NEW_CLIENT, label: t('task.newClient') })
    return opts
  })

  /** The bucket a workspace opens on: its first client, or with the client
   *  pill hidden, the projects without one. */
  const firstBucket = () => (clientHidden ? NO_CLIENT_ID : (clientOptions.value[0]?.id ?? ''))

  const initialClient = (() => {
    // a client-less project preselects the "no client" bucket
    if (clientHidden) return NO_CLIENT_ID
    // any real client in the selected workspace is a valid preset, even one
    // with zero projects yet (its first project can be inline-created)
    if (
      presetClientId &&
      props.clients.some((c) => c.id === presetClientId && c.workspaceId === workspaceId.value)
    ) {
      return presetClientId
    }
    return firstBucket()
  })()
  const clientId = ref(initialClient)

  // switching workspace jumps to that workspace's first bucket (which cascades
  // to a project via the watch below)
  watch(workspaceId, () => {
    clientId.value = firstBucket()
  })

  // where the task can go, plus the "＋ new project" action
  const projectOptions = computed<PillOption[]>(() => [
    ...targetsOf(clientId.value),
    { id: NEW_PROJECT, label: t('task.newProject') },
  ])

  const initialProject = (() => {
    const opts = targetsOf(initialClient)
    if (props.presetProjectId && opts.some((p) => p.id === props.presetProjectId)) {
      return props.presetProjectId
    }
    return firstTargetOf(initialClient)
  })()
  const projectId: Ref<string> = ref(initialProject)

  // switching client jumps to that client's first project, or "no project"
  // (never the trailing "＋ new project" action)
  watch(clientId, () => {
    projectId.value = firstTargetOf(clientId.value)
  })

  // inline "＋ new client" / "＋ new project" — flips the pill into a name-only
  // text input; confirming calls the store, cancelling reverts to the pill.
  // Only one draft is open at a time, so the two share `newName` and the
  // template's `ref="newNameEl"` input.
  const creating = ref<'client' | 'project' | null>(null)
  const newName = ref('')
  const newNameEl = useTemplateRef<HTMLInputElement>('newNameEl')

  function startCreating(kind: 'client' | 'project') {
    creating.value = kind
    newName.value = ''
    void nextTick(() => newNameEl.value?.focus())
  }
  /**
   * Closes the `kind` draft — only that one. A draft's input blurs as it leaves
   * the page, and the client's leaves exactly when a new client hands over to
   * its first project: that late blur must not close the project draft.
   */
  function cancelCreating(kind: 'client' | 'project') {
    if (creating.value !== kind) return
    creating.value = null
    newName.value = ''
  }

  function onClientPick(id: string) {
    if (id === NEW_CLIENT) return startCreating('client')
    clientId.value = id
  }
  function onProjectPick(id: string) {
    if (id === NEW_PROJECT) return startCreating('project')
    projectId.value = id
  }

  async function confirmCreateClient() {
    const name = newName.value.trim()
    if (!name) return
    try {
      const ws = props.workspaces.find((w) => w.id === workspaceId.value)
      const created = await clientsStore.create({
        name,
        color: pickPresetColor(props.clients.length),
        workspaceId: workspaceId.value,
        currency: ws?.currency ?? 'EUR',
      })
      if (created) clientId.value = created.id
      // a brand-new client has no projects yet — hand off straight into
      // project-create instead of leaving the user to click "＋ New project"
      startCreating('project')
    } catch {
      // store already captured `error`; ToastHost surfaces it — just exit input mode
      cancelCreating('client')
    }
  }

  async function confirmCreateProject() {
    const name = newName.value.trim()
    if (!name) return
    try {
      const created = await projectsStore.create({
        name,
        color: pickPresetColor(props.projects.length),
        clientId: clientId.value === NO_CLIENT_ID ? null : clientId.value,
        workspaceId: workspaceId.value,
      })
      cancelCreating('project')
      if (created) {
        projectId.value = created.id
        await nextTick()
        focusAfterProject()
      }
    } catch {
      cancelCreating('project')
    }
  }

  return {
    clientHidden,
    workspaceId,
    workspaceOptions,
    clientId,
    clientOptions,
    projectId,
    projectOptions,
    creating,
    newName,
    onClientPick,
    onProjectPick,
    cancelCreating,
    confirmCreateClient,
    confirmCreateProject,
  }
}
