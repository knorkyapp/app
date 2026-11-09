import { computed, onScopeDispose, watch } from 'vue'
import { getRepository } from '@/storage'
import type { IssueSource, Repository } from '@/storage/Repository'
import { linearAccess } from '@/integrations/issues/linearProvider'
import { githubAccess } from '@/integrations/issues/githubAccess'
import { fetchLinearStatuses } from '@/integrations/issues/linearStatuses'
import { fetchGithubStatuses } from '@/integrations/issues/githubStatuses'
import {
  syncIssueStatuses,
  type CheckedAtStore,
  type StatusSources,
} from '@/integrations/issues/statusSync'
import type { CarriedStore } from '@/integrations/issues/linearGithubLinks'
import { IssueApiError } from '@/integrations/issues/types'
import { integrationsRevision } from '@/integrations/revision'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useViewStore } from '@/stores/view'
import { createLogger } from '@/utils/log'

const log = createLogger('issues')

/** How often the open tasks' issues are read again while the app is in view. */
export const STATUS_SYNC_INTERVAL_MS = 5 * 60_000
/** Coming back to the app reads them again, unless a read is this recent. */
export const STATUS_SYNC_REFOCUS_MS = 60_000
/** Without a word from the tracker on when, a refused rate waits this long. */
const RATE_LIMIT_PAUSE_MS = 15 * 60_000

/** Not a secret: when this device last checked each GitHub issue. */
export const GITHUB_CHECKED_KEY = 'integrations.githubStatusCheckedAt'
/** Not a secret: which GitHub links this device carried over from Linear. */
export const LINEAR_GITHUB_CARRIED_KEY = 'integrations.linearGithubCarried'

const checkedAtStore: CheckedAtStore = {
  async load() {
    const stored = await settingsPersistence.get<unknown>(GITHUB_CHECKED_KEY)
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
    return Object.fromEntries(
      Object.entries(stored as Record<string, unknown>).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    )
  },
  async save(value) {
    await settingsPersistence.set(GITHUB_CHECKED_KEY, value)
  },
}

const carriedStore: CarriedStore = {
  async load() {
    const stored = await settingsPersistence.get<unknown>(LINEAR_GITHUB_CARRIED_KEY)
    return Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : []
  },
  async save(value) {
    await settingsPersistence.set(LINEAR_GITHUB_CARRIED_KEY, value)
  },
}

export interface IssueStatusSyncDeps {
  repository: () => Promise<Repository>
  /** The trackers that may be asked: those on in the settings. One with no
   *  key stored answers nothing. With `attachments`, Linear also says which
   *  pages are attached to its issues. */
  sources: (
    enabled: Record<IssueSource, boolean>,
    options: { attachments: boolean },
  ) => Promise<StatusSources>
  checkedAt: CheckedAtStore
  carried: CarriedStore
  now: () => Date
}

const liveDeps: IssueStatusSyncDeps = {
  repository: getRepository,
  async sources(enabled, options) {
    const linear = linearAccess()
    const github = githubAccess()
    // asked only when a linked issue of that tracker is in view: without a
    // keychain token, whether one is stored is a question to our server
    return {
      linear: enabled.linear
        ? async (ids) =>
            (await linear.hasKey()) ? fetchLinearStatuses(linear, ids, undefined, options) : []
        : null,
      github: enabled.github
        ? async (queries) =>
            (await github.hasKey())
              ? fetchGithubStatuses(github, queries)
              : { reports: [], checked: [] }
        : null,
    }
  },
  checkedAt: checkedAtStore,
  carried: carriedStore,
  now: () => new Date(),
}

/**
 * Keeps the issue badges of the open tasks on screen in step with their
 * trackers: when the client or project in view changes, when a task is
 * linked, when a tracker is connected or its sync switched on, every five
 * minutes while the app is in view, and on coming back to it. Install once,
 * in App.vue.
 *
 * One read at a time; a reason for another during one asks for one more
 * after it. A tracker that limits the rate is left alone until it says it may
 * be asked again, one that refuses the key until its configuration changes.
 */
export function useIssueStatusSync(deps: IssueStatusSyncDeps = liveDeps): void {
  const settings = useSettingsStore()
  const projects = useProjectsStore()
  const view = useViewStore()
  const links = useTaskLinksStore()
  const plan = usePlanStore()

  // A read-only project's links are left as they are: the server would refuse
  // the new states for the plan, and the next read would write them again.
  const projectIds = computed(() => {
    const inView = view.selectedClientId
      ? projects.items.filter((p) => p.clientId === view.selectedClientId).map((p) => p.id)
      : view.selectedLooseProjectId
        ? [view.selectedLooseProjectId]
        : []
    return inView.filter((id) => plan.rules.projectIdEditable(id))
  })

  /** Per tracker: not before this time (rate limit), or not at all (key refused). */
  const pausedUntil: Partial<Record<IssueSource, number>> = {}
  let running: Promise<void> | null = null
  let again = false
  let lastRun = 0

  function enabledNow(): Record<IssueSource, boolean> {
    const now = deps.now().getTime()
    const open = (s: IssueSource) => settings.issueStatusSync[s] && (pausedUntil[s] ?? 0) <= now
    return { linear: open('linear'), github: open('github') }
  }

  function pauseFor(source: IssueSource, err: unknown): void {
    const now = deps.now().getTime()
    if (err instanceof IssueApiError && err.kind === 'auth') {
      pausedUntil[source] = Number.POSITIVE_INFINITY
    } else if (err instanceof IssueApiError && err.kind === 'rateLimit') {
      pausedUntil[source] =
        now + (err.retryAfter !== null ? err.retryAfter * 1000 : RATE_LIMIT_PAUSE_MS)
    }
    // offline or a passing API error: the next reason to read tries again
    log.warn(`could not read the ${source} issue states`, err)
  }

  async function run(): Promise<void> {
    again = false
    const ids = projectIds.value
    const enabled = enabledNow()
    if (ids.length === 0 || (!enabled.linear && !enabled.github)) return
    lastRun = deps.now().getTime()
    const carry = enabled.linear && settings.linkGithubFromLinear
    try {
      const outcome = await syncIssueStatuses({
        repo: await deps.repository(),
        projectIds: ids,
        sources: await deps.sources(enabled, { attachments: carry }),
        checkedAt: deps.checkedAt,
        carried: carry ? deps.carried : undefined,
        now: deps.now,
      })
      for (const [source, err] of Object.entries(outcome.failures)) {
        pauseFor(source as IssueSource, err)
      }
      if (outcome.changes.length > 0 || outcome.linked.length > 0) await links.loadAll()
    } catch (err) {
      // the badges work without it; the next reason to read tries again
      log.warn('could not read the issue states', err)
    }
  }

  function request(): void {
    if (!settings.isLoaded) return
    if (running) {
      again = true
      return
    }
    running = run().finally(() => {
      running = null
      // asked for while this one ran, even in its last moment
      if (again) request()
    })
  }

  // One string, not an array: a fresh array is never equal to the last one,
  // so every reload of a store read here would ask the trackers again — the
  // sync's own reload after it stored a change included.
  const reasons = computed(() =>
    [
      settings.isLoaded,
      projectIds.value.join(','),
      settings.issueStatusSync.linear,
      settings.issueStatusSync.github,
      settings.linkGithubFromLinear,
      links.linkCount,
    ].join('|'),
  )
  watch(reasons, request, { immediate: true })
  // a refused key may only have been an expired session: signing in again
  // deserves a new try too
  watch(
    () => useAccountStore().signedIn,
    (signedIn) => {
      if (!signedIn) return
      delete pausedUntil.linear
      delete pausedUntil.github
      request()
    },
  )
  watch(integrationsRevision, () => {
    // a new key or repository deserves a new try, refused or not
    delete pausedUntil.linear
    delete pausedUntil.github
    request()
  })

  const inView = () => typeof document === 'undefined' || document.visibilityState === 'visible'
  const timer = setInterval(() => {
    if (inView()) request()
  }, STATUS_SYNC_INTERVAL_MS)
  function onVisible(): void {
    if (inView() && deps.now().getTime() - lastRun >= STATUS_SYNC_REFOCUS_MS) request()
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  onScopeDispose(() => {
    clearInterval(timer)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
  })
}
