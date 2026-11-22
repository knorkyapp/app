import { ref } from 'vue'
import { accountApi, type AccountApi } from '@/integrations/accountApi'
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  type ApiKey,
  type ExpiryDays,
} from '@/integrations/apiKeys'
import { ApiError } from '@/sync/apiClient'
import { createLogger } from '@/utils/log'

const log = createLogger('api-keys')

/** What the API keys block shows. */
export type ApiKeysState = 'loading' | 'ready' | 'paid-plan' | 'error' | 'signed-out'

/**
 * Settings → Account → API keys: the list, making a key (shown once) and
 * revoking one. `client` is injectable for tests.
 */
export function useApiKeys(client: () => Promise<AccountApi | null> = accountApi) {
  const state = ref<ApiKeysState>('loading')
  const keys = ref<ApiKey[]>([])
  const apiUrl = ref<string | null>(null)
  /** The key just made, until the user closes the dialog that shows it. */
  const created = ref<string | null>(null)
  const busy = ref(false)

  async function signedIn(): Promise<AccountApi | null> {
    const api = await client()
    if (!api) state.value = 'signed-out'
    return api
  }

  /** Reads the list; never throws. */
  async function load(): Promise<void> {
    const api = await signedIn()
    if (!api) return
    try {
      const list = await listApiKeys(api)
      keys.value = list.keys
      apiUrl.value = list.apiUrl
      state.value = 'ready'
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        state.value = 'paid-plan'
        return
      }
      log.warn('could not load the API keys', String(err))
      state.value = 'error'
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

  async function create(name: string, days: ExpiryDays, readOnly = false): Promise<void> {
    await withBusy(async (api) => {
      created.value = (await createApiKey(api, name, days, readOnly)).key
    })
    await load()
  }

  async function revoke(id: string): Promise<void> {
    await withBusy((api) => revokeApiKey(api, id))
    await load()
  }

  function dismissCreated(): void {
    created.value = null
  }

  return { state, keys, apiUrl, created, busy, load, create, revoke, dismissCreated }
}
