import { onBeforeUnmount, onMounted, ref } from 'vue'
import { hostedConfig } from '@/config/hosted'
import { createLogger } from '@/utils/log'
import { REFRESH_MS, type SharePageState } from './useSharePage'

const log = createLogger('guest-page')

/** The prefix of a project link's token; a client link's is `kns_`. */
export const GUEST_TOKEN_PREFIX = 'knp_'

export interface GuestTask {
  id: string
  title: string
  done: boolean
  /** A day, `YYYY-MM-DD`, shown on the card as in the app. */
  dueDate: string | null
  /** The listed to-do this one sits under; null at the top. */
  parentId: string | null
}

/** A to-do as the server names it; an older server sends no due date. */
interface TaskWire {
  id: string
  title: string
  done: boolean
  due_date?: string | null
  parent_id?: string | null
}

function fromWire(task: TaskWire): GuestTask {
  return {
    id: task.id,
    title: task.title,
    done: task.done,
    dueDate: task.due_date ?? null,
    parentId: task.parent_id ?? null,
  }
}

/** One to-do with its description and dates: `GET /share/project/tasks/{id}`. */
export interface GuestTaskDetails extends GuestTask {
  /** Markdown; empty when there is none. */
  notes: string
  /** A day, `YYYY-MM-DD`. */
  dueDate: string | null
  createdAt: string
  /** Null while the to-do is open. */
  completedAt: string | null
}

/** The server's details answer, as it names things. */
interface DetailsWire {
  task: TaskWire & {
    notes: string
    created_at: string
    completed_at: string | null
  }
}

/** A call the server answered with an error; `status` says which. */
export class GuestCallError extends Error {
  constructor(readonly status: number) {
    super(`status ${status}`)
  }
}

/** What the page shows of `GET /share/project`. */
export interface GuestView {
  project: string
  color: string
  guest: string
  /** Everyone the project's links are for, this guest too, oldest first. */
  guests: string[]
  tasks: GuestTask[]
}

/** What `GET /share/project` answers; an older server sends no `guests`. */
type ViewWire = Omit<GuestView, 'tasks' | 'guests'> & { guests?: string[]; tasks: TaskWire[] }

/** Open to-dos first, as the server sends them; a changed one moves. */
function ordered(tasks: GuestTask[]): GuestTask[] {
  return [...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)]
}

/**
 * The guest's page: the project's to-dos, one to-do's details, adding,
 * renaming and ticking one. The
 * token is what follows the `#` in the address and goes only in the calls'
 * header. A failed write throws, for the page to say so; a link that stopped
 * working turns the page into the "does not work" notice. `fetchImpl` is
 * injectable for tests.
 */
export function useGuestPage(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  const state = ref<SharePageState>('loading')
  const view = ref<GuestView | null>(null)
  const token = window.location.hash.slice(1)
  const base = hostedConfig()?.apiUrl
  let timer: ReturnType<typeof setInterval> | undefined

  function stop(): void {
    clearInterval(timer)
    timer = undefined
  }

  function gone(): void {
    state.value = 'gone'
    view.value = null
    stop()
  }

  async function call(path: string, init: RequestInit = {}): Promise<Response | null> {
    if (!token || !base) {
      gone()
      return null
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (init.body) headers['Content-Type'] = 'application/json'
    const answer = await fetchImpl(`${base}${path}`, { ...init, headers })
    if (answer.status === 404 && path === '/share/project') {
      gone()
      return null
    }
    if (!answer.ok) throw new GuestCallError(answer.status)
    return answer
  }

  async function load(): Promise<void> {
    try {
      const answer = await call('/share/project')
      if (!answer) return
      const shown = (await answer.json()) as ViewWire
      view.value = {
        ...shown,
        guests: shown.guests ?? [shown.guest],
        tasks: ordered(shown.tasks.map(fromWire)),
      }
      state.value = 'ready'
    } catch (err) {
      log.warn('could not load the page', String(err))
      // what the page already shows stays; a refresh tries again
      if (!view.value) state.value = 'failed'
    }
  }

  /**
   * One listed to-do's description and dates, asked for when the guest opens
   * it rather than with every refresh of the list. Throws a `GuestCallError`
   * with 404 when it is no longer on the list; null when the link is gone.
   */
  async function details(id: string): Promise<GuestTaskDetails | null> {
    const answer = await call(`/share/project/tasks/${encodeURIComponent(id)}`)
    if (!answer) return null
    const { task } = (await answer.json()) as DetailsWire
    return {
      ...fromWire(task),
      notes: task.notes,
      createdAt: task.created_at,
      completedAt: task.completed_at,
    }
  }

  /** Adds a to-do on top of the open ones. Throws when it was not saved. */
  async function add(title: string): Promise<void> {
    const answer = await call('/share/project/tasks', {
      method: 'POST',
      body: JSON.stringify({ title }),
    })
    if (!answer || !view.value) return
    const { task } = (await answer.json()) as { task: TaskWire }
    view.value = { ...view.value, tasks: [fromWire(task), ...view.value.tasks] }
  }

  /** A to-do's new title, as the server stored it. Throws when it was not saved. */
  async function rename(id: string, title: string): Promise<void> {
    const answer = await call(`/share/project/tasks/${encodeURIComponent(id)}/title`, {
      method: 'PUT',
      body: JSON.stringify({ title }),
    })
    if (!answer || !view.value) return
    const { task } = (await answer.json()) as { task: { title: string } }
    const tasks = view.value.tasks.map((t) => (t.id === id ? { ...t, title: task.title } : t))
    view.value = { ...view.value, tasks }
  }

  /** Ticks a to-do done or open again. Throws when it was not saved. */
  async function setDone(id: string, done: boolean): Promise<void> {
    const answer = await call(`/share/project/tasks/${encodeURIComponent(id)}/done`, {
      method: 'PUT',
      body: JSON.stringify({ done }),
    })
    if (!answer || !view.value) return
    const tasks = view.value.tasks.map((t) => (t.id === id ? { ...t, done } : t))
    view.value = { ...view.value, tasks: ordered(tasks) }
  }

  onMounted(() => {
    void load()
    timer = setInterval(() => {
      if (!document.hidden) void load()
    }, REFRESH_MS)
  })
  onBeforeUnmount(stop)

  return { state, view, load, details, add, rename, setDone }
}
