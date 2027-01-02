import { createLogger } from '@/utils/log'

const log = createLogger('web')

/** The name `src/pwa/sw.js` keeps its files under. */
const CACHE = 'app-files'

/** None on a page without HTTPS. */
const browserContainer = (): ServiceWorkerContainer | undefined => navigator.serviceWorker

/**
 * Lets the web app open without a connection: registers the service worker
 * (`src/pwa/sw.js`), which keeps the app's files. Installed, it also asks the
 * browser not to clear what it stores, unsent changes included. For signed-in
 * people only: the demo has nothing to come back to. Never throws: the app
 * works without it.
 */
export async function registerServiceWorker(container = browserContainer()): Promise<void> {
  if (!container) return
  try {
    await container.register('/sw.js')
    // In a tab, Firefox would put a question in front of the person for it.
    if (matchMedia('(display-mode: standalone)').matches) await navigator.storage.persist()
  } catch (err) {
    log.warn('could not set the app up for use without a connection', err)
  }
}

/** Undoes `registerServiceWorker`, at sign-out. Never throws. */
export async function removeServiceWorker(container = browserContainer()): Promise<void> {
  if (!container) return
  try {
    await (await container.getRegistration())?.unregister()
    await caches.delete(CACHE)
  } catch (err) {
    log.warn('could not remove the files kept for use without a connection', err)
  }
}
