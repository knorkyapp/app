import { onBeforeUnmount, onMounted, ref } from 'vue'
import { hostedConfig } from '@/config/hosted'
import { createLogger } from '@/utils/log'

const log = createLogger('share-page')

/** How often the open page asks again, for "working now". */
export const REFRESH_MS = 60_000

/** What `GET /share` answers. Amounts and goals only when the owner shows them. */
export interface ShareView {
  client: string
  color: string
  month: string
  first_month: string
  last_month: string
  working_now: { task: string; project: string }[]
  tracked_ms: number
  amount_cents?: number
  currency?: string
  tasks: {
    task: string
    project: string
    identifier: string | null
    tracked_ms: number
    amount_cents?: number
  }[]
  goals?: { label: string; minutes: number }[]
}

export type SharePageState = 'loading' | 'ready' | 'gone' | 'failed'

/** The month before or after `month`, written YYYY-MM. */
export function stepMonth(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, number - 1 + by, 1))
  return date.toISOString().slice(0, 7)
}

/**
 * The page's data. The token is what follows the `#` in the address: a browser
 * never sends that part to a server, so it goes only in this call's header and
 * reaches no log. `fetchImpl` is injectable for tests.
 */
export function useSharePage(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  const state = ref<SharePageState>('loading')
  const view = ref<ShareView | null>(null)
  const token = window.location.hash.slice(1)
  const base = hostedConfig()?.apiUrl
  let timer: ReturnType<typeof setInterval> | undefined

  function stop(): void {
    clearInterval(timer)
    timer = undefined
  }

  async function load(month?: string): Promise<void> {
    if (!token || !base) {
      state.value = 'gone'
      return
    }
    const query = month ? `?month=${encodeURIComponent(month)}` : ''
    try {
      const answer = await fetchImpl(`${base}/share${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (answer.status === 404) {
        state.value = 'gone'
        view.value = null
        stop()
        return
      }
      if (!answer.ok) throw new Error(`status ${answer.status}`)
      view.value = (await answer.json()) as ShareView
      state.value = 'ready'
    } catch (err) {
      log.warn('could not load the page', String(err))
      // what the page already shows stays; a refresh tries again
      if (!view.value) state.value = 'failed'
    }
  }

  onMounted(() => {
    void load()
    timer = setInterval(() => {
      if (!document.hidden) void load(view.value?.month)
    }, REFRESH_MS)
  })
  onBeforeUnmount(stop)

  return { state, view, load }
}
