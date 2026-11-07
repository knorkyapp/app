import { ref } from 'vue'
import { accountApi, type AccountApi } from '@/integrations/accountApi'
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
  updateShareLink,
  type ShareChoices,
  type ShareLink,
} from '@/integrations/shareLinks'
import { ApiError } from '@/sync/apiClient'
import { createLogger } from '@/utils/log'

const log = createLogger('share-links')

/** What the share block shows. */
export type ShareLinksState =
  'loading' | 'ready' | 'paid-plan' | 'unavailable' | 'error' | 'signed-out'

/**
 * One client's share links: reading them, making, changing and revoking one.
 * Each change replaces the list with a new one. Signed out, it never reaches
 * the server. `client` is injectable for tests.
 */
export function useClientShareLinks(
  clientId: () => string,
  client: () => Promise<AccountApi | null> = accountApi,
) {
  const state = ref<ShareLinksState>('loading')
  const links = ref<ShareLink[]>([])
  const busy = ref(false)

  async function signedIn(): Promise<AccountApi | null> {
    const api = await client()
    if (!api) state.value = 'signed-out'
    return api
  }

  /** Reads the links; never throws. */
  async function load(): Promise<void> {
    state.value = 'loading'
    const api = await signedIn()
    if (!api) return
    try {
      const all = await listShareLinks(api)
      links.value = all.filter((l) => l.clientId === clientId())
      state.value = 'ready'
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) state.value = 'paid-plan'
      else if (err instanceof ApiError && err.status === 503) state.value = 'unavailable'
      else {
        log.warn('could not load the share links', String(err))
        state.value = 'error'
      }
    }
  }

  /**
   * Runs `work` with `busy` set; a failure is the caller's to show. `busy` is
   * set before anything is awaited, and a call while busy does nothing: a
   * second click on "Create link" must not make a second link.
   */
  async function withBusy(work: (api: AccountApi) => Promise<void>): Promise<void> {
    if (busy.value) return
    busy.value = true
    try {
      const api = await signedIn()
      if (api) await work(api)
    } finally {
      busy.value = false
    }
  }

  async function create(choices: ShareChoices): Promise<void> {
    await withBusy(async (api) => {
      const made = await createShareLink(api, clientId(), choices)
      links.value = [...links.value, made]
    })
  }

  async function update(id: string, choices: ShareChoices): Promise<void> {
    await withBusy(async (api) => {
      const changed = await updateShareLink(api, id, choices)
      links.value = links.value.map((l) => (l.id === id ? changed : l))
    })
  }

  async function revoke(id: string): Promise<void> {
    await withBusy(async (api) => {
      await revokeShareLink(api, id)
      links.value = links.value.filter((l) => l.id !== id)
    })
  }

  return { state, links, busy, load, create, update, revoke }
}
