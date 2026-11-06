import { ref } from 'vue'
import { accountApi, type AccountApi } from '@/integrations/accountApi'
import {
  listShareLinks,
  revokeShareLink,
  saveShareLink,
  type ShareChoices,
  type ShareLink,
} from '@/integrations/shareLinks'
import { ApiError } from '@/sync/apiClient'
import { createLogger } from '@/utils/log'

const log = createLogger('share-links')

/** What the share block shows. */
export type ShareLinkState =
  'loading' | 'ready' | 'paid-plan' | 'unavailable' | 'error' | 'signed-out'

/**
 * One client's share link: reading it, making or changing it, and revoking it.
 * Signed out, it never reaches the server. `client` is injectable for tests.
 */
export function useClientShareLink(
  clientId: () => string,
  client: () => Promise<AccountApi | null> = accountApi,
) {
  const state = ref<ShareLinkState>('loading')
  const link = ref<ShareLink | null>(null)
  const busy = ref(false)

  async function signedIn(): Promise<AccountApi | null> {
    const api = await client()
    if (!api) state.value = 'signed-out'
    return api
  }

  /** Reads the link; never throws. */
  async function load(): Promise<void> {
    const api = await signedIn()
    if (!api) return
    try {
      const links = await listShareLinks(api)
      link.value = links.find((l) => l.clientId === clientId()) ?? null
      state.value = 'ready'
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) state.value = 'paid-plan'
      else if (err instanceof ApiError && err.status === 503) state.value = 'unavailable'
      else {
        log.warn('could not load the share link', String(err))
        state.value = 'error'
      }
    }
  }

  /** Runs `work` with `busy` set; a failure is the caller's to show. */
  async function withBusy(work: (api: AccountApi) => Promise<void>): Promise<void> {
    const api = await signedIn()
    if (!api) return
    busy.value = true
    try {
      await work(api)
    } finally {
      busy.value = false
    }
  }

  async function save(choices: ShareChoices): Promise<void> {
    await withBusy(async (api) => {
      link.value = await saveShareLink(api, clientId(), choices)
    })
  }

  async function revoke(): Promise<void> {
    await withBusy(async (api) => {
      await revokeShareLink(api, clientId())
      link.value = null
    })
  }

  return { state, link, busy, load, save, revoke }
}
