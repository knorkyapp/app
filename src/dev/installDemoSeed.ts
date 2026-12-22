import { useAccountStore } from '@/stores/account'
import { loadDemoData } from '@/demo/loadDemoData'
import { seedLargeDemo } from './largeDemo'
import { createLogger } from '@/utils/log'

const log = createLogger('demo')

declare global {
  interface Window {
    /** Dev server only: fills the app with the demo data (`src/demo/demoSeed.ts`). */
    __seedDemo?: (options?: SeedOptions) => Promise<string>
  }
}

interface SeedOptions {
  force?: boolean
  /** `large`: years of tasks, time and notes (`largeDemo.ts`). */
  size?: 'large'
}

/**
 * Offers `window.__seedDemo()` in the browser console of the dev server.
 *
 * Signed in, the data would sync into that account, so it refuses unless
 * called with `{ force: true }`. `{ size: 'large' }` adds years of data instead.
 */
export function installDemoSeed(): void {
  window.__seedDemo = async ({ force = false, size } = {}) => {
    if (useAccountStore().signedIn && !force) {
      return 'Signed in: the demo data would sync into this account. Call __seedDemo({ force: true }) to do it anyway.'
    }
    await loadDemoData(size === 'large' ? seedLargeDemo : undefined)
    return 'Demo data added.'
  }
}

/**
 * A phone has no console to type `__seedDemo()` into: opening the dev server
 * with `?seed` in the address (`http://<host>:1420/?seed`) adds the demo data
 * once, then drops `?seed` so a reload does not add it again. `?seed=large`
 * adds the large set.
 */
export async function seedFromUrl(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  if (!params.has('seed')) return
  const size = params.get('seed') === 'large' ? 'large' : undefined
  params.delete('seed')
  const query = params.toString()
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  )
  log.info('seeded the demo data', await window.__seedDemo?.({ size }))
}
