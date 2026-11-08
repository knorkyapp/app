import { useI18n } from 'vue-i18n'
import { useLinkRefusal } from './useLinkRefusal'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { clientOfDefaultProject, isDefaultProjectId } from '@/domain/defaultProject'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useToastsStore } from '@/stores/toasts'
import type { TaskType } from '@/domain/taskTypes'
import { toTaskLink, type ExternalIssue } from '@/integrations/issues/types'

/** What the new-task dialog hands back: where, what, and the issue it named. */
export interface NewTaskPayload {
  projectId: string
  title: string
  /** Left out: the project's default type. */
  taskType?: TaskType
  /** Found by the dialog's `#` lookup; the task is created already linked. */
  issue?: ExternalIssue
}

/**
 * Creates a task from the dialog's payload — plain, or linked to its issue in
 * one transaction. Shared by every host of TaskModal so a linked create fails
 * the same way everywhere: with a toast, and the dialog left open. When the
 * issue is another task's, the toast offers that task; `leave` closes the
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
    }
    try {
      await ensureProject(payload.projectId)
      const task = payload.issue
        ? await links.createFromIssue(input, toTaskLink(payload.issue))
        : await tasks.create(input)
      return task.id
    } catch (err) {
      const { message, taskId } = await refusal.describe(err, 'issues.addFailed')
      if (taskId === null) toasts.show({ message })
      else
        toasts.show({
          message,
          actionLabel: t('issues.openTask'),
          onAction: () => {
            leave()
            refusal.openTask(taskId)
          },
        })
      return null
    }
  }

  return { createTask }
}
