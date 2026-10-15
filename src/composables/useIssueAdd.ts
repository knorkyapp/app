import { ref } from 'vue'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { toTaskLink, type ExternalIssue } from '@/integrations/issues/types'
import { useLinkRefusal, type LinkRefusal } from './useLinkRefusal'

/** The Issues panel's Add: an issue becomes a task, linked to it. */
export function useIssueAdd() {
  const tasks = useTasksStore()
  const links = useTaskLinksStore()
  const refusal = useLinkRefusal()

  const linkedTask = (issue: ExternalIssue) => links.taskForIssue(issue.source, issue.externalId)

  // Tracks which issue's Add is currently in flight, so its button can disable
  // itself — best-effort re-entry protection, not the full defense: the store's
  // createFromIssue still throws on a duplicate link, and that rejection is
  // caught below rather than left to become an unhandled rejection.
  const addingId = ref<string | null>(null)
  // Deliberately separate from the search error: an Add failure and a search
  // failure are unrelated causes and must never overwrite each other.
  const addError = ref<LinkRefusal | null>(null)

  async function add(issue: ExternalIssue, projectId: string): Promise<void> {
    if (!projectId || linkedTask(issue)) return
    addingId.value = issue.externalId
    addError.value = null
    try {
      await links.createFromIssue({ projectId, title: issue.title }, toTaskLink(issue))
      // The panel outlives the page it sits next to, so a task list rendered
      // before this click is holding stale data. `lookup` is what the task list
      // renders; `reload` keeps `items` consistent for the store's own project.
      // Both swallow their errors internally, so neither can mask an Add failure.
      await Promise.all([tasks.loadAll(), tasks.reload()])
    } catch (err) {
      // another task holds the issue: the refusal names it, and the links
      // re-read on the way show the issue as added from here on
      addError.value = await refusal.describe(err, 'issues.addFailed')
    } finally {
      addingId.value = null
    }
  }

  function openTask(issue: ExternalIssue): void {
    const id = linkedTask(issue)
    if (id) refusal.openTask(id)
  }

  return { linkedTask, addingId, addError, add, openTask }
}
