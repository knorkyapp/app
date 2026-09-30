import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { todayRange } from '@/utils/datetime'

/**
 * Reload everything an edit to today's tracked time invalidates: the per-task
 * totals every list renders, and today's entries behind the header figures.
 * Shared so the task list and the task details can't drift into refreshing
 * different halves of the app after the same edit.
 */
export async function refreshAfterTimeEdit(): Promise<void> {
  const tasks = useTasksStore()
  const entries = useEntriesStore()
  await Promise.all([tasks.loadTotals(), entries.load(todayRange())])
}
