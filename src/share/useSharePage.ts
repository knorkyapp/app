import { onBeforeUnmount, onMounted, ref } from 'vue'
import { hostedConfig } from '@/config/hosted'
import { createLogger } from '@/utils/log'

const log = createLogger('share-page')

/** How often the open page asks again, for "working now". */
export const REFRESH_MS = 60_000

/** One issue linked to a task: its name, and its web address when it has one. */
export interface ShareIssue {
  identifier: string
  url?: string
}

/** One month of the client's time. Tasks, amounts and goals only when the link shows them. */
export interface ShareReport {
  month: string
  first_month: string
  last_month: string
  tracked_ms: number
  amount_cents?: number
  currency?: string
  tasks?: {
    task: string
    project: string
    /** The first issue's name; `issues` has them all (a server before it sends only this). */
    identifier: string | null
    issues?: ShareIssue[]
    tracked_ms: number
    amount_cents?: number
  }[]
  goals?: { label: string; minutes: number }[]
}

/** What `GET /share` answers: only the sections the link shows. */
export interface ShareView {
  client: string
  color: string
  working_now?: { task: string; project: string }[]
  report?: ShareReport
}

export type SharePageState = 'loading' | 'ready' | 'gone' | 'failed'

/**
 * A task row's issues: all of them when the server sends them, else the one
 * name an older server sends. An address that is not http or https is
 * dropped, so the page never makes a link of a script.
 */
export function issuesOf(row: { identifier: string | null; issues?: ShareIssue[] }): ShareIssue[] {
  const all = row.issues ?? (row.identifier ? [{ identifier: row.identifier }] : [])
  return all.map(({ identifier, url }) =>
    url && /^https?:\/\//i.test(url.trim()) ? { identifier, url } : { identifier },
  )
}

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
  // only the latest call's answer is shown: a refresh that set out before the
  // reader paged to another month must not bring the old month back
  let latest = 0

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
    const call = ++latest
    try {
      const answer = await fetchImpl(`${base}/share${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (call !== latest) return
      if (answer.status === 404) {
        state.value = 'gone'
        view.value = null
        stop()
        return
      }
      if (!answer.ok) throw new Error(`status ${answer.status}`)
      const shown = (await answer.json()) as ShareView
      if (call !== latest) return
      view.value = shown
      state.value = 'ready'
    } catch (err) {
      if (call !== latest) return
      log.warn('could not load the page', String(err))
      // what the page already shows stays; a refresh tries again
      if (!view.value) state.value = 'failed'
    }
  }

  onMounted(() => {
    void load()
    timer = setInterval(() => {
      if (!document.hidden) void load(view.value?.report?.month)
    }, REFRESH_MS)
  })
  onBeforeUnmount(stop)

  return { state, view, load }
}
