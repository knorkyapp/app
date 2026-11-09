import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { IssueSource } from '@/storage/Repository'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'

/** A note on a link, worded for the screen: what to say, and the task to offer. */
export interface LinkRefusal {
  message: string
  /** the other task the note is about, when it can be opened */
  taskId: string | null
  /** a link that was made, on an issue other tasks hold too; else a failure */
  warning?: boolean
}

/**
 * Words a failed issue link for the user, and warns when a linked issue is
 * also on other tasks — allowed, but rarely meant. Shared by every place that
 * adds or links an issue, so the notes read the same everywhere.
 */
export function useLinkRefusal() {
  const { t } = useI18n()
  const router = useRouter()
  const tasks = useTasksStore()
  const links = useTaskLinksStore()

  /** `failedKey` words the failure, with `{message}` for the error's text. */
  function describe(err: unknown, failedKey: string): LinkRefusal {
    return { message: t(failedKey, { message: (err as Error).message }), taskId: null }
  }

  /**
   * The warning for an issue just linked to `taskId`, when other tasks hold it
   * too; null when none does. `issue` names it (ENG-214). Read after the
   * store has the new link, so the task itself is never counted.
   */
  async function sharedWarning(
    taskId: string,
    source: IssueSource,
    externalId: string,
    issue: string,
  ): Promise<LinkRefusal | null> {
    const others = links.tasksForIssue(source, externalId).filter((id) => id !== taskId)
    if (others.length === 0) return null
    // the other task may have come by sync since the tasks were read
    if (!tasks.lookup.has(others[0])) await tasks.loadAll()
    const first = tasks.lookup.get(others[0]) ?? null
    const offered = first?.id ?? null
    if (others.length > 1) {
      return {
        message: t('issues.alsoLinkedMany', { issue, count: others.length }),
        taskId: offered,
        warning: true,
      }
    }
    // no task to name: unreadable, or gone meanwhile
    const message = first
      ? t('issues.alsoLinked', { issue, task: first.title })
      : t('issues.alsoLinkedElsewhere', { issue })
    return { message, taskId: offered, warning: true }
  }

  function openTask(taskId: string): void {
    void router.push(`/task/${taskId}/edit`)
  }

  return { describe, sharedWarning, openTask }
}
