import { useI18n } from 'vue-i18n'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useToastsStore } from '@/stores/toasts'
import { toTaskLink, type ExternalIssue } from '@/integrations/issues/types'

/** What the new-task dialog hands back: where, what, and the issue it named. */
export interface NewTaskPayload {
  projectId: string
  title: string
  /** Found by the dialog's `#` lookup; the task is created already linked. */
  issue?: ExternalIssue
}

/**
 * Creates a task from the dialog's payload — plain, or linked to its issue in
 * one transaction. Shared by every host of TaskModal so a linked create fails
 * the same way everywhere: with a toast, and the dialog left open.
 */
export function useCreateTask() {
  const tasks = useTasksStore()
  const links = useTaskLinksStore()
  const toasts = useToastsStore()
  const { t } = useI18n()

  /** True when the task exists now. */
  async function createTask(payload: NewTaskPayload): Promise<boolean> {
    const input = { projectId: payload.projectId, title: payload.title }
    try {
      if (payload.issue) await links.createFromIssue(input, toTaskLink(payload.issue))
      else await tasks.create(input)
      return true
    } catch (err) {
      toasts.show({ message: t('issues.addFailed', { message: (err as Error).message }) })
      return false
    }
  }

  return { createTask }
}
