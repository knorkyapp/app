import { BUILD_ID, browserEnv, reloadForMissingFile, type UpdateEnv } from '@/platform/webUpdate'
import { useSchemaUpgradeStore } from '@/stores/schemaUpgrade'

/** How long until the server is asked again by itself. */
export const ASK_AGAIN_MS = 10_000

/**
 * Resolves once the server says that this build is the one it serves now.
 *
 * Asked before the browser's database is rebuilt for another schema. That
 * drops every row and downloads them again, so it needs the server; and the
 * service worker can start a build that is not the current one, older or newer
 * than the one that wrote the database. Which of them is right only the server
 * knows: after a rollback it is the older one.
 *
 * When the server has another build, the app loads afresh to get it. Without
 * an answer the launch waits, in the dialog the store drives.
 */
export async function untilCurrentBuild(env: UpdateEnv = browserEnv): Promise<void> {
  const store = useSchemaUpgradeStore()
  const askAgain = (): void => store.retryConnection()
  window.addEventListener('online', askAgain)
  try {
    for (;;) {
      const id = await env.fetchBuildId()
      if (id === BUILD_ID) return
      if (id !== null && reloadForMissingFile(window.location.href, env)) {
        return await new Promise(() => undefined) // the page is leaving
      }
      await store.waitForConnection(ASK_AGAIN_MS)
    }
  } finally {
    window.removeEventListener('online', askAgain)
    store.needsConnection = false
  }
}
