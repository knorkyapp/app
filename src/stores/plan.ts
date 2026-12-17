import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { settingKey } from '@/config/app'
import { accountApi } from '@/integrations/accountApi'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { createLogger } from '@/utils/log'
import { NO_LIMITS, parseAccountAnswer, type AccountAnswer } from '@/capabilities/accountAnswer'
import {
  countItems,
  overLimit,
  planRules,
  type CreatePlace,
  type LimitedKind,
  type PlanItems,
} from '@/capabilities/planRules'
import type { Limits } from '@/capabilities/editableSet'
import { restorePlanRefusals } from '@/capabilities/restorePlanRefusals'
import { PlanLimitError } from '@/capabilities/planLimitError'
import { hasFeature, type Feature } from '@/capabilities/features'
import { useAccountStore } from './account'
import { useSyncStore } from './sync'
import { useWorkspacesStore } from './workspaces'
import { useClientsStore } from './clients'
import { useProjectsStore } from './projects'
import { useTasksStore } from './tasks'
import type { ImportPreview } from '@/utils/importPreview'

const log = createLogger('plan')

// The last answer, kept so limits and read-only work offline and at launch.
const CACHE_KEY = settingKey('plan.account')
// Whose first upload is held back: the over-limit window opens again after a relaunch.
const BLOCKED_KEY = settingKey('plan.blockedUpload')

interface Cached {
  subject: string
  answer: AccountAnswer
}

/** A check's result: the answer in hand, and whether the server could not be asked. */
interface Outcome {
  answer: AccountAnswer | null
  failed: boolean
}

interface BlockedUpload {
  /** What is over the limit; none when the plan could not be read. */
  kinds: LimitedKind[]
  resume: () => Promise<void>
  subject: string
}

/** The kept answer, if it is one this build reads; anything else is ignored. */
function readKept(value: unknown): Cached | null {
  if (typeof value !== 'object' || value === null) return null
  const { subject, answer } = value as Record<string, unknown>
  if (typeof subject !== 'string') return null
  const parsed = parseAccountAnswer(answer)
  return parsed ? { subject, answer: parsed } : null
}

/** Why the upgrade window opened: the kind that hit its limit, or a read-only item. */
export type UpgradeReason = LimitedKind | 'read-only'

/**
 * The signed-in account's plan, as the data server's capabilities describe
 * it (docs/capabilities.md). Signed out, or on a server without limits,
 * nothing is limited and nothing here gets in the way.
 */
export const usePlanStore = defineStore('plan', () => {
  const account = useAccountStore()
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const sync = useSyncStore()

  const cached = ref<Cached | null>(null)
  const upgradeFor = ref<UpgradeReason | null>(null)
  const checking = ref(false)
  /**
   * A first upload held back because the data is over the plan's limits, or,
   * with no kinds, because the plan could not be read. Only for `subject`.
   */
  const blockedUpload = ref<BlockedUpload | null>(null)
  // Checks may overlap: only the newest one keeps its answer.
  let requests = 0
  let newest: Promise<Outcome> | null = null

  /** The answer for whoever is signed in now; never another account's. */
  const answer = computed<AccountAnswer | null>(() => {
    const subject = account.account?.subject
    return subject && cached.value?.subject === subject ? cached.value.answer : null
  })
  const limits = computed(() => answer.value?.capabilities.limits ?? NO_LIMITS)
  const label = computed(() => answer.value?.capabilities.label ?? null)
  const upgradeUrl = computed(() => answer.value?.upgradeUrl ?? null)
  const manageUrl = computed(() => answer.value?.manageUrl ?? null)
  /** Whether the server sells plans. A self-hosted one sends neither link: there is none to show. */
  const offered = computed(() => upgradeUrl.value !== null || manageUrl.value !== null)
  const canDeleteAccount = computed(() => answer.value?.canDeleteAccount ?? false)

  /** Whether the signed-in account may use `feature`; without an answer, yes. */
  function has(feature: Feature): boolean {
    return hasFeature(answer.value, feature)
  }
  /** Whether the account may use the AI chat that builds the dashboard. */
  const aiChat = computed(() => has('ai-chat'))

  // What the rules count is what the stores hold: they re-read after every
  // change of their own and every sync, so the counts never lag behind.
  const items = computed<PlanItems>(() => ({
    workspaces: [...workspaces.lookup.values()],
    clients: [...clients.lookup.values()],
    projects: [...projects.lookup.values()],
    taskCount: tasks.lookup.size,
  }))
  // Before the lists are read, an empty list says nothing: everything would
  // look read-only. Until then the server alone decides.
  const itemsRead = computed(
    () => workspaces.allLoaded && clients.allLoaded && projects.allLoaded && tasks.allLoaded,
  )
  const rules = computed(() => planRules(itemsRead.value ? limits.value : NO_LIMITS, items.value))
  const limited = computed(() => !rules.value.unlimited)

  /** Re-reads the workspaces, clients, projects and tasks the rules count. */
  async function refreshItems(): Promise<void> {
    await Promise.all([
      workspaces.loadAll(),
      clients.loadAll(),
      projects.loadAll(),
      tasks.loadAll(),
    ])
  }

  /**
   * Asks the server for the account's capabilities and keeps the answer.
   * Offline or refused, the last answer stays: being offline is no reason to
   * change what the account may do. A new answer with more room than the
   * last one puts back the changes the server refused for the plan.
   */
  async function check(): Promise<AccountAnswer | null> {
    return (await ask()).answer
  }

  /** `check`, also saying whether the server could not be asked or did not answer. */
  async function ask(): Promise<Outcome> {
    const subject = account.account?.subject
    if (!subject) return { answer: null, failed: false }
    let current = request(subject, ++requests)
    newest = current
    let outcome = await current
    // A check that started meanwhile has the newest word: its outcome is the
    // caller's too, so an older one never reads as "no limits" on its own.
    while (newest !== current) {
      current = newest
      outcome = await current
    }
    return outcome
  }

  /** One GET /account; only the newest request keeps what it reads. */
  async function request(subject: string, mine: number): Promise<Outcome> {
    checking.value = true
    try {
      const api = await accountApi()
      if (!api) return { answer: answer.value, failed: false }
      const parsed = parseAccountAnswer(JSON.parse(await api.send('/account', { method: 'GET' })))
      // a newer check answers for itself, and an answer is only for whoever asked
      if (mine !== requests || account.account?.subject !== subject) {
        return { answer: answer.value, failed: false }
      }
      if (!parsed) {
        log.warn('the account answer is not one this build reads; treating it as no limits')
        cached.value = null
        await settingsPersistence.set(CACHE_KEY, null)
        return { answer: null, failed: false }
      }
      const before = cached.value?.subject === subject ? cached.value.answer : null
      cached.value = { subject, answer: parsed }
      await settingsPersistence.set(CACHE_KEY, cached.value)
      if (before && roomier(parsed.capabilities.limits, before.capabilities.limits)) {
        void restoreRefused()
      }
      return { answer: parsed, failed: false }
    } catch (e) {
      log.warn('could not read the account capabilities', e)
      return { answer: answer.value, failed: true }
    } finally {
      if (mine === requests) checking.value = false
    }
  }

  /** The changes refused for the plan, back on the device and to the server. */
  async function restoreRefused(): Promise<void> {
    try {
      const n = await sync.restoreMany((restoreOne) =>
        restorePlanRefusals(sync.rejections, restoreOne, (r, e) =>
          log.warn(`could not put back a change to ${r.tableName} the plan had refused`, e),
        ),
      )
      if (n > 0) log.info(`restored ${n} changes the plan had refused`)
    } catch (e) {
      log.warn('could not put back the changes the plan had refused', e)
    }
  }

  /**
   * Reads the kept answer, then asks the server once in the background. A
   * first upload held back before a relaunch is asked about again.
   */
  async function init(): Promise<void> {
    const kept = readKept(await settingsPersistence.get<unknown>(CACHE_KEY))
    // a check may have answered while the kept one was read
    if (cached.value === null) cached.value = kept
    if (!account.signedIn) return
    void check()
    const blocked = await settingsPersistence.get<{ subject: string }>(BLOCKED_KEY)
    if (blocked && blocked.subject === account.account?.subject) void account.turnOnSync()
  }

  async function rememberBlocked(subject: string | null): Promise<void> {
    await settingsPersistence.set(BLOCKED_KEY, subject ? { subject } : null)
  }

  /**
   * Before a first upload: whether what this device holds fits the account's
   * plan. If not, nothing is uploaded; the over-limit window opens and
   * `resume` runs once the account has room (moment 1 of the billing design).
   */
  async function fitsBeforeUpload(resume: () => Promise<void>): Promise<boolean> {
    const subject = account.account?.subject ?? null
    const { failed } = await ask()
    await refreshItems()
    // Not read, and no answer kept: what the plan allows is unknown, so the
    // upload waits as it would over the limits. The window offers to try again.
    const unread = failed && answer.value === null
    const kinds = unread ? [] : overLimit(limits.value, countItems(items.value))
    if (!unread && kinds.length === 0) {
      blockedUpload.value = null
      await rememberBlocked(null)
      return true
    }
    blockedUpload.value = subject ? { kinds, resume, subject } : null
    await rememberBlocked(subject)
    return false
  }

  /**
   * "I've upgraded" or "Try again": asks again, and uploads when the data
   * fits now. Throws when the upload fails.
   */
  async function retryBlockedUpload(): Promise<boolean> {
    const blocked = blockedUpload.value
    if (!blocked) return true
    const { failed } = await ask()
    if (failed && answer.value === null) return false
    const kinds = overLimit(limits.value, countItems(items.value))
    if (kinds.length > 0) {
      blockedUpload.value = { ...blocked, kinds }
      return false
    }
    blockedUpload.value = null
    await rememberBlocked(null)
    try {
      await blocked.resume()
    } catch (e) {
      // the window comes back, so the user can try again
      blockedUpload.value = blocked
      await rememberBlocked(account.account?.subject ?? null)
      throw e
    }
    return true
  }

  /**
   * "Not now": nothing is uploaded; the caller signs out and the app stays
   * local. Also once sync starts another way, or the account signs out.
   */
  async function dropBlockedUpload(): Promise<void> {
    blockedUpload.value = null
    await rememberBlocked(null)
  }

  // A held-back upload belongs to the account it was held for.
  watch(
    () => account.account?.subject,
    (subject) => {
      if (blockedUpload.value && blockedUpload.value.subject !== subject) {
        void dropBlockedUpload()
      }
    },
  )

  /** Opens the upgrade window and stops the caller when `refusal` is set. */
  function guard(refusal: UpgradeReason | null): void {
    if (refusal === null) return
    askUpgrade(refusal)
    throw new PlanLimitError(refusal)
  }

  const readOnlyUnless = (editable: boolean): UpgradeReason | null =>
    editable ? null : 'read-only'

  /** Before creating a workspace, client, project or task at `place`. */
  function guardCreate(kind: LimitedKind, place: CreatePlace = {}): void {
    guard(rules.value.refuseCreate(kind, place))
  }

  function guardWorkspace(id: string): void {
    guard(readOnlyUnless(rules.value.workspaceEditable(id)))
  }

  function guardClient(id: string): void {
    guard(readOnlyUnless(rules.value.clientEditable(id)))
  }

  /** A project not known here yet is left to the server, unless it is a client's default project. */
  function guardProject(id: string): void {
    guard(readOnlyUnless(rules.value.projectIdEditable(id)))
  }

  /** Before changing a task, its time or its links, or starting its timer: its project decides. */
  function guardTask(taskId: string): void {
    const task = tasks.lookup.get(taskId)
    if (task) guardProject(task.projectId)
  }

  /**
   * For screens that write on their own: false, with the upgrade window
   * open, when `check` refuses. Nothing is thrown, so nothing shows an error.
   */
  function allows(check: () => void): boolean {
    try {
      check()
      return true
    } catch (e) {
      if (e instanceof PlanLimitError) return false
      throw e
    }
  }

  /**
   * Before an import writes anything: where it writes must be editable, and
   * what it adds must fit. Only the kinds it adds are held to their limits.
   */
  function guardImport(preview: ImportPreview): void {
    if (rules.value.unlimited) return
    guardWorkspace(preview.workspaceId)
    for (const id of preview.existingClientIds) guardClient(id)
    for (const id of preview.existingProjectIds) guardProject(id)
    const added: Record<LimitedKind, number> = {
      workspace: 0,
      client: preview.newClients,
      project: preview.newProjects,
      task: preview.newTasks,
    }
    const now = countItems(items.value)
    const after = {
      workspace: now.workspace,
      client: now.client + added.client,
      project: now.project + added.project,
      task: now.task + added.task,
    }
    guard(overLimit(limits.value, after).find((kind) => added[kind] > 0) ?? null)
  }

  /** Whether a task can still be changed; for screens that show it. */
  function taskEditable(task: { projectId: string }): boolean {
    return rules.value.projectIdEditable(task.projectId)
  }

  function askUpgrade(reason: UpgradeReason): void {
    upgradeFor.value = reason
  }

  function closeUpgrade(): void {
    upgradeFor.value = null
  }

  // A refusal for the plan says the kept answer is out of date.
  watch(
    () => sync.rejections.filter((r) => r.code === 402 && r.dismissedAt === null).length,
    (now, before) => {
      if (now > (before ?? 0)) void check()
    },
  )

  return {
    // the kept answer itself: the phone audit sets it to show the plan's states
    cached,
    answer,
    limits,
    limited,
    label,
    upgradeUrl,
    manageUrl,
    offered,
    canDeleteAccount,
    has,
    aiChat,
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
    guardImport,
    allows,
    taskEditable,
    askUpgrade,
    closeUpgrade,
  }
})

/** Whether `now` allows more of something than `before` did. */
export function roomier(now: Limits, before: Limits): boolean {
  return (['workspaces', 'clients', 'projects', 'tasks'] as const).some((key) => {
    const a = now[key]
    const b = before[key]
    return b !== null && (a === null || a > b)
  })
}

/** Whether two sets of limits are the same, value by value. */
export function sameLimits(a: Limits, b: Limits): boolean {
  return (['workspaces', 'clients', 'projects', 'tasks'] as const).every((key) => a[key] === b[key])
}
