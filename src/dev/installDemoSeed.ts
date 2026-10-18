import { getRepository } from '@/storage'
import { useAccountStore } from '@/stores/account'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { reloadSynced } from '@/stores/reloadSynced'
import { seedDemo } from './demoSeed'
import { createLogger } from '@/utils/log'

const log = createLogger('demo')

declare global {
  interface Window {
    /** Dev server only: fills the app with the demo data (`src/dev/demoSeed.ts`). */
    __seedDemo?: (options?: { force?: boolean }) => Promise<string>
  }
}

/**
 * Offers `window.__seedDemo()` in the browser console of the dev server.
 *
 * Signed in, the data would sync into that account, so it refuses unless
 * called with `{ force: true }`.
 */
export function installDemoSeed(): void {
  window.__seedDemo = async ({ force = false } = {}) => {
    if (useAccountStore().signedIn && !force) {
      return 'Signed in: the demo data would sync into this account. Call __seedDemo({ force: true }) to do it anyway.'
    }
    await seedDemo(await getRepository())
    await reloadSynced()
    const first = useClientsStore().items[0]
    if (first) useViewStore().selectClient(first.id)
    return 'Demo data added.'
  }
}

/**
 * A phone has no console to type `__seedDemo()` into: opening the dev server
 * with `?seed` in the address (`http://<host>:1420/?seed`) adds the demo data
 * once, then drops `?seed` so a reload does not add it again.
 */
export async function seedFromUrl(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  if (!params.has('seed')) return
  params.delete('seed')
  const query = params.toString()
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  )
  log.info('seeded the demo data', await window.__seedDemo?.())
}
