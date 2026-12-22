import { getRepository } from '@/storage'
import type { Repository } from '@/storage/Repository'
import { useClientsStore } from '@/stores/clients'
import { useSyncStore } from '@/stores/sync'
import { useViewStore } from '@/stores/view'
import { reloadSynced } from '@/stores/reloadSynced'
import { seedDemo } from './demoSeed'

/**
 * Writes the demo data into the open repository, re-reads the stores and opens
 * the first client. Imported only when asked for, so the data stays out of the
 * code every visit loads. The caller decides whether this repository may take
 * it: the signed-out web demo always may, a signed-in one would sync it.
 */
export async function loadDemoData(
  seed: (repo: Repository) => Promise<void> = seedDemo,
): Promise<void> {
  await seed(await getRepository())
  await reloadSynced()
  // A page already open reads straight from the repository, as the month
  // overview does, and only reads again on this.
  useSyncStore().announceReload()
  const first = useClientsStore().items[0]
  if (first) useViewStore().selectClient(first.id)
}
