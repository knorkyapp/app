import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { settingKey } from '@/config/app'
import { getRepository } from '@/storage'
import { accountApi } from '@/integrations/accountApi'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { createLogger } from '@/utils/log'
import { NO_LIMITS, parseAccountAnswer, type AccountAnswer } from '@/capabilities/accountAnswer'
import {
  countItems,
  overLimit,
  planRules,
  type LimitedKind,
  type PlanItems,
} from '@/capabilities/planRules'
import { isUnlimited } from '@/capabilities/editableSet'
import { restorePlanRefusals } from '@/capabilities/restorePlanRefusals'
import { useAccountStore } from './account'
import { useSyncStore } from './sync'
import { useWorkspacesStore } from './workspaces'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import { PlanLimitError } from '@/capabilities/planLimitError'

const log = createLogger('plan')

// The last answer, kept so limits and read-only work offline and at launch.
const CACHE_KEY = settingKey('plan.account')

interface Cached {
  subject: string
  answer: AccountAnswer
}

/** Why the upgrade window opened: the kind that hit its limit, or a read-only item. */
export type UpgradeReason = LimitedKind | 'read-only'

const EMPTY_ITEMS: PlanItems = { workspaces: [], clients: [], projects: [] }

/**
 * The signed-in account's plan, as the data server's capabilities describe
 * it (docs/capabilities.md). Signed out, or on a server without limits,
 * nothing is limited and nothing here gets in the way.
 */
export const usePlanStore = defineStore('plan', () => {
  const account = useAccountStore()
  const cached = ref<Cached | null>(null)
  const items = ref<PlanItems>(EMPTY_ITEMS)
  const upgradeFor = ref<UpgradeReason | null>(null)
  const checking = ref(false)
  /** A first upload held back because the data is over the plan's limits. */
  const blockedUpload = ref<{ kinds: LimitedKind[]; resume: () => Promise<void> } | null>(null)

  /** The answer for whoever is signed in now; never another account's. */
  const answer = computed<AccountAnswer | null>(() => {
    const subject = account.account?.subject
    return subject && cached.value?.subject === subject ? cached.value.answer : null
  })
  const limits = computed(() => answer.value?.capabilities.limits ?? NO_LIMITS)
  const limited = computed(() => !isUnlimited(limits.value))
  const label = computed(() => answer.value?.capabilities.label ?? null)
  const upgradeUrl = computed(() => answer.value?.upgradeUrl ?? null)
  const manageUrl = computed(() => answer.value?.manageUrl ?? null)
  const rules = computed(() => planRules(limits.value, items.value))

  // Reads can finish out of order: one begun before a change must not
  // overwrite what a later read found, or a new project goes uncounted.
  let latestRead = 0
  let newest: Promise<void> = Promise.resolve()

  /**
   * Re-reads the workspaces, clients and projects the rules count. Resolves
   * once the newest read has landed, even when a later one overtook this one.
   */
  function refreshItems(): Promise<void> {
    const thisRead = ++latestRead
    const read = readItems(thisRead)
    newest = read
    return read.then(() => (thisRead === latestRead ? undefined : newest))
  }

  async function readItems(thisRead: number): Promise<void> {
    try {
      const repo = await getRepository()
      const [workspaces, clients, projects] = await Promise.all([
        repo.listAllWorkspaces(),
        repo.listAllClients(),
        repo.listAllProjects(),
      ])
      if (thisRead !== latestRead) return
      items.value = { workspaces, clients, projects }
    } catch (e) {
      log.warn('could not read the items the plan counts', e)
    }
  }

  /**
   * Asks the server for the account's capabilities and keeps the answer.
   * Offline or refused, the last answer stays: being offline is no reason to
   * change what the account may do.
   */
  async function check(): Promise<AccountAnswer | null> {
    const subject = account.account?.subject
    if (!subject) return null
    checking.value = true
    try {
      const api = await accountApi()
      if (!api) return answer.value
      const parsed = parseAccountAnswer(JSON.parse(await api.send('/account', { method: 'GET' })))
      if (!parsed) {
        log.warn('the account answer is not one this build reads; treating it as no limits')
        cached.value = null
        await settingsPersistence.set(CACHE_KEY, null)
        return null
      }
      cached.value = { subject, answer: parsed }
      await settingsPersistence.set(CACHE_KEY, cached.value)
      return parsed
    } catch (e) {
      log.warn('could not read the account capabilities', e)
      return answer.value
    } finally {
      checking.value = false
    }
  }

  /** Reads the kept answer and the items, then asks the server once in the background. */
  async function init(): Promise<void> {
    cached.value = await settingsPersistence.get<Cached>(CACHE_KEY)
    await refreshItems()
    if (account.signedIn) void check()
  }

  /**
   * Before a first upload: whether what this device holds fits the account's
   * plan. If not, nothing is uploaded; the over-limit window opens and
   * `resume` runs once the account has room (moment 1 of the billing design).
   */
  async function fitsBeforeUpload(resume: () => Promise<void>): Promise<boolean> {
    await check()
    await refreshItems()
    const kinds = overLimit(limits.value, countItems(items.value))
    if (kinds.length === 0) return true
    blockedUpload.value = { kinds, resume }
    return false
  }

  /** "I've upgraded": asks again, and uploads when the data fits now. */
  async function retryBlockedUpload(): Promise<boolean> {
    const blocked = blockedUpload.value
    if (!blocked) return true
    await check()
    if (overLimit(limits.value, countItems(items.value)).length > 0) return false
    blockedUpload.value = null
    await blocked.resume()
    return true
  }

  /** "Not now": nothing is uploaded; the caller signs out and the app stays local. */
  function dropBlockedUpload(): void {
    blockedUpload.value = null
  }

  /** Opens the upgrade window and stops the caller when `allowed` is false. */
  function guard(allowed: boolean, reason: UpgradeReason): void {
    if (allowed) return
    askUpgrade(reason)
    throw new PlanLimitError(reason)
  }

  /** Before creating a workspace, client or project. */
  function guardCreate(kind: LimitedKind, workspaceId = '', clientId: string | null = null): void {
    const r = rules.value
    if (kind === 'workspace') guard(r.canCreateWorkspace(), kind)
    else if (kind === 'client') guard(r.canCreateClient(workspaceId), kind)
    else guard(r.canCreateProject(workspaceId, clientId), kind)
  }

  function guardWorkspace(id: string): void {
    guard(rules.value.workspaceEditable(id), 'read-only')
  }

  function guardClient(id: string): void {
    guard(rules.value.clientEditable(id), 'read-only')
  }

  /** A project not known here yet is left to the server. */
  function guardProject(id: string): void {
    const project = items.value.projects.find((p) => p.id === id)
    if (project) guard(rules.value.projectEditable(id, project.clientId ?? null), 'read-only')
  }

  /** Before changing a task or starting its timer: its project decides. */
  function guardTask(taskId: string): void {
    const task = useTasksStore().lookup.get(taskId)
    if (task) guardProject(task.projectId)
  }

  /** Whether a task can still be changed; for screens that show it. */
  function taskEditable(task: { projectId: string }): boolean {
    const project = items.value.projects.find((p) => p.id === task.projectId)
    return !project || rules.value.projectEditable(project.id, project.clientId ?? null)
  }

  function askUpgrade(reason: UpgradeReason): void {
    upgradeFor.value = reason
  }

  function closeUpgrade(): void {
    upgradeFor.value = null
  }

  // The stores re-read their lists after every change and every sync: the
  // counts follow.
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  watch(
    () => [workspaces.lookup, clients.lookup, projects.lookup, workspaces.items, clients.items],
    () => void refreshItems(),
  )

  // A refusal for the plan says the kept answer is out of date.
  const sync = useSyncStore()
  watch(
    () => sync.rejections.filter((r) => r.code === 402 && r.dismissedAt === null).length,
    (now, before) => {
      if (now > (before ?? 0)) void check()
    },
  )

  // More room than before: the changes refused for the plan go through now.
  watch(limits, (now, before) => {
    if (!before || !roomier(now, before)) return
    void restorePlanRefusals(sync.rejections, (id) => sync.restore(id)).then((n) => {
      if (n > 0) log.info(`restored ${n} changes the plan had refused`)
    })
  })

  return {
    // the kept answer itself: the phone audit sets it to show the plan's states
    cached,
    answer,
    limits,
    limited,
    label,
    upgradeUrl,
    manageUrl,
    rules,
    upgradeFor,
    checking,
    blockedUpload,
    init,
    check,
    refreshItems,
    fitsBeforeUpload,
    retryBlockedUpload,
    dropBlockedUpload,
    guardCreate,
    guardWorkspace,
    guardClient,
    guardProject,
    guardTask,
    taskEditable,
    askUpgrade,
    closeUpgrade,
  }
})

/** Whether `now` allows more of something than `before` did. */
function roomier(now: typeof NO_LIMITS, before: typeof NO_LIMITS): boolean {
  return (['workspaces', 'clients', 'projects', 'tasks'] as const).some((key) => {
    const a = now[key]
    const b = before[key]
    return b !== null && (a === null || a > b)
  })
}
