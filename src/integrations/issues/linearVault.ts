import type { TokenVault } from '@/integrations/tokenVault'
import { readViewer, VIEWER_QUERY } from './linearProvider'
import { webLinearAccess } from './webLinearAccess'

/**
 * The browser's Linear key, kept on our server. Saving sends it there, where
 * Linear checks it first; testing asks Linear who it belongs to, through the
 * server, since the browser never holds it again.
 */
export function webLinearVault(access = webLinearAccess()): TokenVault {
  return {
    has: () => access.hasKey(),
    save: (key) => access.saveKey(key),
    async test() {
      if (!(await access.hasKey())) return null
      try {
        return await readViewer(await access.send(VIEWER_QUERY))
      } catch (err) {
        return { ok: false, message: (err as Error).message }
      }
    },
    remove: () => access.deleteKey(),
  }
}
