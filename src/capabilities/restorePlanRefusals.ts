// After an upgrade, the changes the server refused for the plan (code 402)
// go back on the device and to the server: the user never has to find them in
// the "not saved" list (docs/sync.md, "Rejected changes").
import type { Rejection } from '@/sync/rejections'
import { groupRejections } from '@/utils/rejectionGroups'

/** The code a refusal for the account's plan carries. */
export const PLAN_REFUSED = 402

// Parents before children: a row whose parent is not on the device yet
// cannot be restored (PARENT_MISSING).
const TABLE_RANK: Record<string, number> = {
  workspaces: 0,
  clients: 1,
  projects: 2,
  tasks: 3,
}

export function isPlanRefusal(r: Pick<Rejection, 'code' | 'dismissedAt'>): boolean {
  return r.code === PLAN_REFUSED && r.dismissedAt === null
}

/** The newest kept change of each refused row, parents first. */
export function planRefusalsToRestore(rejections: readonly Rejection[]): Rejection[] {
  return groupRejections(rejections.filter(isPlanRefusal))
    .map((g) => g.newest)
    .filter((r) => r.localRow !== null)
    .sort((a, b) => (TABLE_RANK[a.tableName] ?? 9) - (TABLE_RANK[b.tableName] ?? 9))
}

/**
 * Restores each one; a row whose parent was not back yet is tried again after
 * the others, up to `rounds` times. Any other failure goes to `failed`, and
 * that row stays in the list for the user. Returns how many came back.
 */
export async function restorePlanRefusals(
  rejections: readonly Rejection[],
  restore: (id: number) => Promise<void>,
  failed: (rejection: Rejection, error: unknown) => void = () => {},
  rounds = 3,
): Promise<number> {
  let left = planRefusalsToRestore(rejections)
  let restored = 0
  for (let round = 0; round < rounds && left.length > 0; round++) {
    const again: Rejection[] = []
    for (const r of left) {
      try {
        await restore(r.id)
        restored++
      } catch (e) {
        if (String(e).includes('PARENT_MISSING')) again.push(r)
        else failed(r, e)
      }
    }
    if (again.length === left.length) break
    left = again
  }
  return restored
}
