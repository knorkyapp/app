import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLinkRefusal } from './useLinkRefusal'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { clientOfDefaultProject, isDefaultProjectId } from '@/domain/defaultProject'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useToastsStore } from '@/stores/toasts'
import type { TaskType } from '@/domain/taskTypes'
import { toTaskLink, type ExternalIssue } from '@/integrations/issues/types'
import { isPlanLimitError } from '@/capabilities/planLimitError'

/** What the new-task dialog hands back: where, what, and the issue it named. */
export interface NewTaskPayload {
  projectId: string
  title: string
  /** Left out: the project's default type. */
  taskType?: TaskType
  /** The note the task is made from; the dialog never sets it, its host does. */
  noteId?: string
  /** Found by the dialog's `#` lookup; the task is created already linked. */
  issue?: ExternalIssue
}

/**
 * Creates a task from the dialog's payload — plain, or linked to its issue in
 * one transaction. Shared by every host of TaskModal so a linked create fails
 * the same way everywhere: with a toast, and the dialog left open. When other
 * tasks hold the issue too, a toast says so and offers one; `leave` closes the
 * host's dialog on the way there.
 */
export function useCreateTask(leave: () => void = () => {}) {
  const tasks = useTasksStore()
  const links = useTaskLinksStore()
  const toasts = useToastsStore()
  const { t } = useI18n()
  const refusal = useLinkRefusal()
  const projects = useProjectsStore()

  /** A task "without a project" goes to its client's no-project project,
   *  which the first such task makes (domain/defaultProject.ts). */
  async function ensureProject(projectId: string): Promise<void> {
    if (!isDefaultProjectId(projectId) || projects.items.some((p) => p.id === projectId)) return
    await projects.ensureDefault({
      clientId: clientOfDefaultProject(projectId),
      name: t('task.noProject'),
    })
  }

  /** The new task's id, or null when it could not be created. */
  async function createTask(payload: NewTaskPayload): Promise<string | null> {
    const input = {
      projectId: payload.projectId,
      title: payload.title,
      taskType: payload.taskType,
      noteId: payload.noteId,
    }
    try {
      await ensureProject(payload.projectId)
      if (!payload.issue) return (await tasks.create(input)).id
      const { issue } = payload
      const task = await links.createFromIssue(input, toTaskLink(issue))
      await warnShared(task.id, issue)
      return task.id
    } catch (err) {
      // the plan's upgrade window says why
      if (!isPlanLimitError(err)) {
        toasts.show({ message: refusal.describe(err, 'issues.addFailed').message })
      }
      return null
    }
  }

  /** Says so when other tasks hold the issue too, offering one of them. */
  async function warnShared(taskId: string, issue: ExternalIssue): Promise<void> {
    const shared = await refusal.sharedWarning(
      taskId,
      issue.source,
      issue.externalId,
      issue.identifier,
    )
    if (!shared) return
    const other = shared.taskId
    toasts.show(
      other === null
        ? { message: shared.message }
        : {
            message: shared.message,
            actionLabel: t('issues.openTask'),
            onAction: () => {
              leave()
              refusal.openTask(other)
            },
          },
    )
  }

  return { createTask }
}

/**
 * The handler a host of the new-task dialog wires to its `create`: creates,
 * then closes the dialog, or with "Create more" on keeps it open, empty for
 * the next task. The host gives the dialog `ref="taskModal"`. `reload`
 * refreshes what the host shows.
 */
export function useNewTaskDialog(close: () => void, reload: () => Promise<unknown>) {
  const { createTask } = useCreateTask(close)
  const taskModal = useTemplateRef<{ startNext: () => void }>('taskModal')
  async function onCreate(payload: NewTaskPayload, { more }: { more: boolean }) {
    if (!(await createTask(payload))) return // the toast said why; keep the dialog
    if (more) taskModal.value?.startNext()
    else close()
    await reload()
  }
  return { onCreate }
}
