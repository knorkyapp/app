import { watch } from 'vue'
import { getRepository } from '@/storage'
import type { Repository } from '@/storage/Repository'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import { integrationsRevision } from '@/integrations/revision'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { createIssueLinkResolver } from '@/utils/issueLinkResolver'
import { fillPendingLinks } from '@/utils/fillPendingLinks'
import type { LinkResolver } from '@/utils/superProductivityImport'
import { createLogger } from '@/utils/log'

const log = createLogger('issues')

export interface PendingLinkFillDeps {
  repository: () => Promise<Repository>
  /** A fresh resolver per run: it remembers which trackers refused, and a
   *  token saved since the last run deserves a new try. */
  resolver: () => LinkResolver
}

const liveDeps: PendingLinkFillDeps = {
  repository: getRepository,
  resolver: () =>
    createIssueLinkResolver({ linear: createLinearProvider(), github: createGithubProvider() }),
}

/**
 * Fills in imported issue links that wait for their identifier and URL: once
 * at startup, and again whenever a tracker token or repository list is saved.
 * Install once, in App.vue.
 *
 * A save during a run asks for one more run after it, never two at once:
 * both would ask the tracker about the same issues.
 */
export function usePendingLinkFill(deps: PendingLinkFillDeps = liveDeps): void {
  const links = useTaskLinksStore()
  let running: Promise<void> | null = null
  let again = false

  async function run(): Promise<void> {
    do {
      again = false
      try {
        const { filled } = await fillPendingLinks(await deps.repository(), deps.resolver())
        if (filled > 0) await links.loadAll()
      } catch (err) {
        // the app works without the details; the next start tries again
        log.warn('could not fill in waiting issue links', err)
      }
    } while (again)
  }

  function request(): void {
    if (running) {
      again = true
      return
    }
    running = run().finally(() => {
      running = null
    })
  }

  request()
  watch(integrationsRevision, request)
}
