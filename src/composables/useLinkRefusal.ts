import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { IssueAlreadyLinkedError, TaskAlreadyLinkedError } from '@/storage/linkErrors'

/** A failed link or add, worded for the screen: what to say, and the task to offer. */
export interface LinkRefusal {
  message: string
  /** the task that already holds the issue, when it can be opened */
  taskId: string | null
}

/**
 * Words a refused issue link for the user, and opens the task that holds the
 * issue. Shared by every place that adds or links an issue, so the refusal
 * reads the same everywhere.
 */
export function useLinkRefusal() {
  const { t } = useI18n()
  const router = useRouter()
  const tasks = useTasksStore()
  const links = useTaskLinksStore()

  /** `failedKey` words any other failure, with `{message}` for the error's text. */
  async function describe(err: unknown, failedKey: string): Promise<LinkRefusal> {
    if (err instanceof IssueAlreadyLinkedError) {
      // The screen did not know the issue was taken: the link came by sync, or
      // after it loaded. Re-read both, so it shows the issue as added and the
      // holder's title is at hand. Both stores keep their own errors.
      await Promise.all([links.loadAll(), tasks.lookup.has(err.taskId) || tasks.loadAll()])
      const task = tasks.lookup.get(err.taskId)
      // no task to name: deleted along with its project or client, or unreadable
      return task
        ? {
            message: t('issues.alreadyLinked', { issue: err.issue, task: task.title }),
            taskId: task.id,
          }
        : { message: t('issues.alreadyLinkedElsewhere', { issue: err.issue }), taskId: null }
    }
    if (err instanceof TaskAlreadyLinkedError) {
      return { message: t('issues.taskAlreadyLinked', { issue: err.issue }), taskId: null }
    }
    return { message: t(failedKey, { message: (err as Error).message }), taskId: null }
  }

  function openTask(taskId: string): void {
    void router.push(`/task/${taskId}/edit`)
  }

  return { describe, openTask }
}
