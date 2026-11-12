import { ref } from 'vue'
import { accountApi, type AccountApi } from '@/integrations/accountApi'
import {
  createProjectShareLink,
  listProjectShareLinks,
  revokeProjectShareLink,
  type ProjectShareLink,
} from '@/integrations/projectShareLinks'
import { ApiError } from '@/sync/apiClient'
import { createLogger } from '@/utils/log'
import type { ShareLinksState } from './useClientShareLinks'

const log = createLogger('project-share-links')

/**
 * One project's guest links: reading them, making and revoking one. Signed
 * out, it never reaches the server. `client` is injectable for tests.
 */
export function useProjectShareLinks(
  projectId: () => string,
  client: () => Promise<AccountApi | null> = accountApi,
) {
  const state = ref<ShareLinksState>('loading')
  const links = ref<ProjectShareLink[]>([])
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
      const all = await listProjectShareLinks(api)
      links.value = all.filter((l) => l.projectId === projectId())
      state.value = 'ready'
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) state.value = 'paid-plan'
      else if (err instanceof ApiError && err.status === 503) state.value = 'unavailable'
      else {
        log.warn('could not load the guest links', String(err))
        state.value = 'error'
      }
    }
  }

  /** Runs `work` with `busy` set; a second call while busy does nothing. */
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

  async function create(guestName: string, fieldLabel: string): Promise<void> {
    await withBusy(async (api) => {
      const made = await createProjectShareLink(api, projectId(), guestName, fieldLabel)
      links.value = [...links.value, made]
    })
  }

  async function revoke(id: string): Promise<void> {
    await withBusy(async (api) => {
      await revokeProjectShareLink(api, id)
      links.value = links.value.filter((l) => l.id !== id)
    })
  }

  return { state, links, busy, load, create, revoke }
}
