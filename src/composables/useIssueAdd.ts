import { ref } from 'vue'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { toTaskLink, type ExternalIssue } from '@/integrations/issues/types'
import { useLinkRefusal, type LinkRefusal } from './useLinkRefusal'
import { isPlanLimitError } from '@/capabilities/planLimitError'

/** The Issues panel's Add: an issue becomes a task, linked to it. */
export function useIssueAdd() {
  const tasks = useTasksStore()
  const links = useTaskLinksStore()
  const refusal = useLinkRefusal()

  const linkedTask = (issue: ExternalIssue) => links.taskForIssue(issue.source, issue.externalId)

  // Tracks which issue's Add is currently in flight, so its button can disable
  // itself: storage would take a second task for the same issue, so a double
  // click must not reach it. Once added, the panel offers the task instead.
  const addingId = ref<string | null>(null)
  // A failed Add, or the warning that other tasks hold the issue too (linked
  // by sync after the panel read its links). Deliberately separate from the
  // search error: unrelated causes must never overwrite each other.
  const addNote = ref<LinkRefusal | null>(null)

  async function add(issue: ExternalIssue, projectId: string): Promise<void> {
    if (!projectId || linkedTask(issue) || addingId.value !== null) return
    addingId.value = issue.externalId
    addNote.value = null
    try {
      const task = await links.createFromIssue({ projectId, title: issue.title }, toTaskLink(issue))
      addNote.value = await refusal.sharedWarning(
        task.id,
        issue.source,
        issue.externalId,
        issue.identifier,
      )
      // The panel outlives the page it sits next to, so a task list rendered
      // before this click is holding stale data. `lookup` is what the task list
      // renders; `reload` keeps `items` consistent for the store's own project.
      // Both swallow their errors internally, so neither can mask an Add failure.
      await Promise.all([tasks.loadAll(), tasks.reload()])
    } catch (err) {
      // the plan's upgrade window says why
      if (!isPlanLimitError(err)) addNote.value = refusal.describe(err, 'issues.addFailed')
    } finally {
      addingId.value = null
    }
  }

  function openTask(issue: ExternalIssue): void {
    const id = linkedTask(issue)
    if (id) refusal.openTask(id)
  }

  return { linkedTask, addingId, addNote, add, openTask }
}
