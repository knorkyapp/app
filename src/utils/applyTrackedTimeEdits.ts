import type { TimeEntry } from '@/domain/types'
import type { Repository } from '@/storage/Repository'
import type { EntryEdit } from '@/utils/trackedTimeEdit'

/**
 * Store what `planTrackedTimeEdit` planned for `entries`. A changed entry is
 * credited its whole new length: `updateEntry` only rewrites the credited time
 * when the clock times move, and an entry that ran beside other timers can be
 * given exactly its clock length, which moves nothing but must still end its
 * share.
 */
export async function applyTrackedTimeEdits(
  repo: Repository,
  edits: EntryEdit[],
  entries: TimeEntry[],
  deviceId: string,
): Promise<void> {
  const byId = new Map(entries.map((e) => [e.id, e]))
  for (const edit of edits) {
    if (edit.kind === 'delete') {
      await repo.deleteEntry(edit.id)
      continue
    }
    const entry = byId.get(edit.id)
    if (!entry) continue
    await repo.updateEntry(
      edit.id,
      { startTime: edit.startTime, endTime: edit.endTime, note: entry.note, taskId: entry.taskId },
      // the loaded row, never the patch, or nothing would ever look "changed"
      {
        startTime: entry.startTime,
        endTime: entry.endTime,
        note: entry.note,
        taskId: entry.taskId,
      },
    )
    const length = Date.parse(edit.endTime) - Date.parse(edit.startTime)
    await repo.setEntryDuration(edit.id, length, deviceId)
  }
}
