import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { getSyncBackend } from '@/platform'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { hostedConfig, resourceFor } from '@/config/hosted'
import { pendingCount } from '@/utils/syncErrors'
import { useSyncStore, type Prepared } from './sync'
import { usePlanStore } from './plan'
import { settingKey } from '@/config/app'
import { dropPendingBodies, waitingNoteCount } from '@/notes/pendingBodies'
import { saveNotesInTime } from '@/notes/quitSave'
import type { FirstScreen } from '@/auth/oidc'

const MODE_KEY = settingKey('sync.mode')
const LOGIN_URL_KEY = settingKey('sync.loginUrl')
const CLIENT_ID_KEY = settingKey('sync.clientId')
const API_URL_KEY = settingKey('sync.apiUrl')
// Who signed in here last. Deliberately outside the credential store: it is
// not a secret, and it has to survive a sign-out — the whole point is to
// notice when the *next* sign-in is somebody else.
const LAST_SUBJECT_KEY = settingKey('sync.lastSubject')
// How each account that signed in here is shown (email, else name), by
// subject — so the account-switch question can name the previous owner in
// words rather than by an opaque id, even after a relaunch.
const ACCOUNT_LABELS_KEY = settingKey('sync.accountLabels')

/**
 * Where this install signs in.
 *
 * `hosted` is the default and what almost everybody uses: the addresses are
 * baked into the build and there is nothing to fill in. `self` is for someone
 * running their own `docker compose` — their own login server *and* their own
 * data server, which is why all four fields belong together.
 */
export type SyncMode = 'hosted' | 'self'

/** Who is signed in. Deliberately carries no token: what the screens hold
 *  can reach a devtools console or a log. */
export interface Account {
  endpoint: string
  subject: string
  email: string | null
  name: string | null
}

/**
 * What a self-hosted install needs.
 *
 * Three things, not four: the OAuth resource indicator the token is issued for
 * is the data server's own address, so it is derived rather than asked for.
 * See `resourceFor`.
 */
export interface SelfHostedConfig {
  loginUrl: string
  clientId: string
  apiUrl: string
}

/** The addresses in force, plus the resource indicator derived from them. */
export interface EffectiveConfig extends SelfHostedConfig {
  resource: string
}

const EMPTY_SELF: SelfHostedConfig = { loginUrl: '', clientId: '', apiUrl: '' }

/**
 * The first-sync question, while it is open. `switchedFrom` names the account
 * the data on this device belongs to when somebody else just signed in — then
 * only *Keep the server's copy* and *Cancel* are on offer, because uploading
 * another account's rows is refused by the server's ownership check.
 */
export interface FirstRunQuestion {
  switchedFrom: string | null
}

/** What a first sign-in on this device does, or `'ask'` for the dialog. */
export type FirstRunDecision = 'connect' | 'upload' | 'discard' | 'ask'

/**
 * Decides the first sync after a sign-in. See "First sign-in" and "The
 * auto-created Default workspace" in docs/sync.md.
 *
 * `localRows` does not count the lone, untouched default workspace every
 * install creates by itself. Such a device has nothing worth asking about:
 * against an account with data it discards (so no second, local-only
 * "Default" appears beside the account's own), against an empty account it
 * uploads (so that default becomes the account's first workspace) — unless
 * a different account signed in, whose default it is not.
 *
 * A switch is decided first, whether or not sync is already on: the previous
 * account's session may have been refused in the background, which never
 * signs it out, so its sync can still be on here. Connecting would hand this
 * account the previous one's rows and queue; discarding (`sync_enable`
 * signs the previous sync out first) or asking is the only way on.
 */
export function decideFirstRun(prepared: Prepared, switched: boolean): FirstRunDecision {
  // Even an untouched default is the previous account's row: never upload
  // it to this one.
  if (switched) return prepared.localRows > 0 ? 'ask' : 'discard'
  if (prepared.alreadyEnabled) return 'connect'
  if (prepared.localRows === 0) return prepared.serverHasData ? 'discard' : 'upload'
  if (prepared.serverHasData) return 'ask'
  return 'upload'
}

/**
 * The optional sync account.
 *
 * An install that never signs in never calls any of this, and the app works
 * fully without it. The platform's sync backend (`@/platform`) does the
 * signing in: the desktop through its loopback listener, the web app by
 * leaving for the sign-in page and coming back (`completedSignIn`).
 */
export const useAccountStore = defineStore('account', () => {
  const account = ref<Account | null>(null)
  const mode = ref<SyncMode>('hosted')
  const self = ref<SelfHostedConfig>({ ...EMPTY_SELF })
  const busy = ref(false)
  const error = ref<string | null>(null)
  const loaded = ref(false)
  const lastSubject = ref<string | null>(null)
  const accountLabels = ref<Record<string, string>>({})
  /**
   * Set when the account that just signed in is not the one that signed in
   * here before.
   *
   * The data already on this machine belongs to the previous account.
   * Uploading it under the new user is rejected by the server's ownership
   * check, permanently and per operation, which wedges the whole upload queue.
   * So the switch has to be noticed and said out loud before sync starts,
   * while the cure is still just "delete the local data".
   */
  const switchedAccount = ref<{ previous: string; current: string } | null>(null)
  /** Open while the first sync after a sign-in waits for the user's choice. */
  const firstRun = ref<FirstRunQuestion | null>(null)
  /**
   * Set when sign-out was refused because this many changes have not been
   * uploaded yet. The sign-out guard dialog is open while it is set.
   */
  const signOutPending = ref<number | null>(null)

  /** What this build was compiled with, or null if it was compiled with none. */
  const hosted = computed(() => hostedConfig())
  /** False in a build compiled without hosted addresses. */
  const hostedAvailable = computed(() => hosted.value !== null)

  /**
   * The addresses actually in force, whichever mode is chosen. Everything
   * downstream reads this and never the two halves, so there is one answer to
   * "where does this install sign in".
   */
  const effective = computed<EffectiveConfig>(() => {
    const chosen =
      mode.value === 'hosted'
        ? (hosted.value ?? EMPTY_SELF)
        : {
            loginUrl: self.value.loginUrl.trim(),
            clientId: self.value.clientId.trim(),
            apiUrl: self.value.apiUrl.trim(),
          }
    return { ...chosen, resource: resourceFor(chosen.apiUrl) }
  })

  const signedIn = computed(() => account.value !== null)
  /** Enough in place to attempt a sign-in. All three are required: without a
   *  data server there is no resource to request a token for, and Logto then
   *  issues an opaque one the data server cannot verify. */
  const configured = computed(
    () =>
      effective.value.loginUrl !== '' &&
      effective.value.clientId !== '' &&
      effective.value.apiUrl !== '',
  )
  /** What to show as the signed-in identity: the e-mail, which names the account exactly. */
  const label = computed(
    () => account.value?.email ?? account.value?.name ?? account.value?.subject ?? null,
  )
  /** What to call the person signed in: their name, else what `label` shows. */
  const displayName = computed(() => account.value?.name?.trim() || label.value)

  /**
   * Reads who is signed in again. The sync connector's token source clears a
   * session the sign-in server refuses, in the background; this is how the
   * account shown here finds out, once sync says it needs a sign-in.
   */
  async function reloadSession(): Promise<void> {
    if (!loaded.value) return
    try {
      account.value = await (await getSyncBackend()).authStatus()
    } catch {
      // Unreadable credential store: leave what is shown alone.
    }
  }

  watch(
    () => useSyncStore().status,
    (status) => {
      if (status?.state === 'signin') void reloadSession()
      // Launched signed in as somebody other than the account sync is on
      // for: Rust did not connect, and the switch question is back.
      if (status?.state === 'switched' && firstRun.value === null)
        firstRun.value = { switchedFrom: ownerLabel(status.message ?? '') }
    },
  )

  /** How an account that signed in here is shown: its email or name when
   *  known, else its subject id. */
  function ownerLabel(subject: string): string {
    return accountLabels.value[subject] ?? subject
  }

  /** Reads the stored choice and whoever is already signed in. */
  async function load(): Promise<void> {
    if (loaded.value) return
    const [storedMode, loginUrl, clientId, apiUrl, subject, labels] = await Promise.all([
      settingsPersistence.get<string>(MODE_KEY),
      settingsPersistence.get<string>(LOGIN_URL_KEY),
      settingsPersistence.get<string>(CLIENT_ID_KEY),
      settingsPersistence.get<string>(API_URL_KEY),
      settingsPersistence.get<string>(LAST_SUBJECT_KEY),
      settingsPersistence.get<Record<string, string>>(ACCOUNT_LABELS_KEY),
    ])
    accountLabels.value = labels ?? {}
    self.value = {
      loginUrl: loginUrl ?? '',
      clientId: clientId ?? '',
      apiUrl: apiUrl ?? '',
    }
    // A build with no hosted addresses cannot be in hosted mode, whatever was
    // stored — otherwise the only thing on screen is a button that cannot work.
    mode.value = storedMode === 'self' || !hostedAvailable.value ? 'self' : 'hosted'
    lastSubject.value = subject ?? null
    loaded.value = true
    const backend = await getSyncBackend()
    try {
      account.value = await backend.authStatus()
    } catch {
      // No bridge, or the credential store is unreadable. Not signed in is the
      // honest answer, and it is also the safe one.
      account.value = null
    }
    // The web app comes back from the sign-in page as a fresh page load: the
    // rest of the sign-in runs now.
    let completed: Account | null = null
    try {
      completed = await backend.completedSignIn()
    } catch (e) {
      error.value = String(e)
    }
    if (completed) {
      busy.value = true
      try {
        await afterSignIn(completed)
      } catch (e) {
        error.value = String(e)
      } finally {
        busy.value = false
      }
    }
  }

  /** Switches between the hosted service and a self-hosted one. */
  async function setMode(next: SyncMode): Promise<void> {
    if (next === 'hosted' && !hostedAvailable.value) return
    mode.value = next
    await settingsPersistence.set(MODE_KEY, next)
  }

  /** Saves the self-hosted addresses. Has no effect on hosted mode. */
  async function saveSelfHosted(next: SelfHostedConfig): Promise<void> {
    self.value = { ...next }
    await Promise.all([
      settingsPersistence.set(LOGIN_URL_KEY, next.loginUrl.trim()),
      settingsPersistence.set(CLIENT_ID_KEY, next.clientId.trim()),
      settingsPersistence.set(API_URL_KEY, next.apiUrl.trim()),
    ])
  }

  function config() {
    const { loginUrl, clientId, resource, apiUrl } = effective.value
    // The session stores `apiUrl` alongside `resource`: sync runs in the
    // background and cannot ask the screens for an address later.
    return { endpoint: loginUrl, clientId, resource, apiUrl }
  }

  /** Records who signed in, notices an account switch, and starts the first sync. */
  async function afterSignIn(signedInAs: Account): Promise<void> {
    // Compared before it is recorded, or the switch is never visible.
    if (lastSubject.value !== null && lastSubject.value !== signedInAs.subject) {
      switchedAccount.value = { previous: lastSubject.value, current: signedInAs.subject }
    }
    account.value = signedInAs
    lastSubject.value = signedInAs.subject
    await settingsPersistence.set(LAST_SUBJECT_KEY, signedInAs.subject)
    const shown = signedInAs.email ?? signedInAs.name
    if (shown) {
      accountLabels.value = { ...accountLabels.value, [signedInAs.subject]: shown }
      await settingsPersistence.set(ACCOUNT_LABELS_KEY, accountLabels.value)
    }
    void usePlanStore().check()
    await startSync()
  }

  /** Opens the sign-in page — or, with `register`, the page that creates an
   *  account — and waits; on the web, leaves for it. Resolves once the
   *  account is stored. */
  async function signIn(screen: FirstScreen = 'sign-in'): Promise<void> {
    if (busy.value) return
    busy.value = true
    error.value = null
    try {
      await afterSignIn(await (await getSyncBackend()).signIn(config(), screen))
    } catch (e) {
      error.value = String(e)
      // Left as it was. A failed sign-in must not appear to sign the user out
      // of a session they already had.
    } finally {
      busy.value = false
    }
  }

  /**
   * Dismisses the account-switch warning.
   *
   * Only the person reading it can say whether the local data is a problem, so
   * this acknowledges rather than resolves. The cure is Settings → Danger, or
   * signing out.
   */
  function acknowledgeSwitch(): void {
    switchedAccount.value = null
  }

  /**
   * Checks the session is still good, rather than only that one was stored.
   *
   * A refusal means the server has forgotten the session — revoked elsewhere,
   * expired, rebuilt — and Rust has already cleared it, so the account is
   * dropped here too. A network failure means nothing of the sort, and must
   * leave the account alone: being offline is not being signed out.
   */
  async function refresh(): Promise<void> {
    if (!signedIn.value || busy.value) return
    busy.value = true
    try {
      account.value = await (await getSyncBackend()).refresh(config())
      // "Check account" is also where someone looks after paying.
      if (account.value) void usePlanStore().check()
    } catch (e) {
      const message = String(e)
      if (message.includes('the sign-in server refused')) {
        account.value = null
        error.value = message
      }
    } finally {
      busy.value = false
    }
  }

  /**
   * Starts the first sync on this device: asks Rust what is here and on the
   * server, then connects, uploads or discards on its own — or opens the
   * first-run question when only the user can decide.
   */
  async function startSync(): Promise<void> {
    const sync = useSyncStore()
    const prepared = await sync.prepare()
    if (!prepared) return
    // Rust knows whose sync is on here even when this session did not see
    // the switch happen (a relaunch after the question was cancelled).
    const switchedFrom = switchedAccount.value?.previous ?? prepared.switchedFrom ?? null
    const decision = decideFirstRun(prepared, switchedFrom !== null)
    if (decision === 'ask') {
      firstRun.value = { switchedFrom: switchedFrom === null ? null : ownerLabel(switchedFrom) }
      return
    }
    await enableSync(decision)
  }

  /**
   * `sync.enable`, and after a discard a full reload, the way Settings →
   * Danger reloads after a wipe: the discard deleted every local row under
   * the running app, so every store, the timer and the launch-time default
   * workspace gate must start again from the emptied database.
   */
  async function enableSync(choice: 'connect' | 'upload' | 'discard'): Promise<void> {
    const plan = usePlanStore()
    // Nothing is uploaded while this device holds more than the plan allows:
    // the over-limit window opens instead and resumes here after an upgrade.
    // An upload that fits, or any other choice, ends a held-back upload.
    if (choice === 'upload') {
      if (!(await plan.fitsBeforeUpload(() => enableSync(choice)))) return
    } else {
      await plan.dropBlockedUpload()
    }
    await useSyncStore().enable(choice)
    if (choice === 'discard') {
      // the notes they belong to went with the local rows
      dropPendingBodies()
      window.location.reload()
    }
  }

  /** Settings' *Turn on sync*, for a signed-in device whose sync is off —
   *  after *Cancel* in the first-run question, say. */
  async function turnOnSync(): Promise<void> {
    if (busy.value || !signedIn.value) return
    busy.value = true
    error.value = null
    try {
      await startSync()
    } catch (e) {
      error.value = String(e)
    } finally {
      busy.value = false
    }
  }

  /**
   * The answer to the first-run question. `null` is *Cancel*: stay signed in,
   * sync nothing. `'upload'` is not on offer after an account switch and is
   * ignored then.
   */
  async function answerFirstRun(choice: 'upload' | 'discard' | null): Promise<void> {
    const question = firstRun.value
    if (!question || busy.value) return
    if (choice === null) {
      firstRun.value = null
      return
    }
    if (choice === 'upload' && question.switchedFrom !== null) return
    busy.value = true
    error.value = null
    try {
      await enableSync(choice)
      // The previous account's data is gone, so the warning about it is moot.
      if (choice === 'discard') switchedAccount.value = null
    } catch (e) {
      error.value = String(e)
    } finally {
      firstRun.value = null
      busy.value = false
    }
  }

  /**
   * Signs out of this machine. The local data stays.
   *
   * Sync goes first: changes still waiting to upload refuse it (`PENDING:<n>`)
   * and open the sign-out guard instead, so they are never dropped silently.
   * `force` signs out anyway, keeping them in the not-saved list on this
   * device.
   */
  async function signOut(force = false): Promise<void> {
    if (busy.value) return
    busy.value = true
    error.value = null
    // An open note's text joins the upload queue the guard counts; a text
    // that could not be stored in time counts as waiting too.
    await saveNotesInTime()
    const unsavedNotes = waitingNoteCount()
    if (!force && unsavedNotes > 0) {
      signOutPending.value = unsavedNotes + (useSyncStore().status?.pending ?? 0)
      busy.value = false
      return
    }
    try {
      await useSyncStore().disable(force)
    } catch (e) {
      const pending = pendingCount(e)
      if (pending !== null) signOutPending.value = pending
      else error.value = String(e)
      busy.value = false
      return
    }
    signOutPending.value = null
    try {
      await (await getSyncBackend()).signOut(config())
      account.value = null
    } catch (e) {
      error.value = String(e)
      // The token may or may not be revoked server-side, but this machine is
      // signed out either way — Rust clears the credential store regardless.
      account.value = null
    } finally {
      busy.value = false
    }
    // a first upload held back for the plan was this account's
    await usePlanStore().dropBlockedUpload()
  }

  /** Closes the sign-out guard without signing out. */
  function cancelSignOut(): void {
    signOutPending.value = null
  }

  function dismissError(): void {
    error.value = null
  }

  return {
    account,
    loaded,
    mode,
    self,
    hosted,
    hostedAvailable,
    effective,
    busy,
    error,
    signedIn,
    configured,
    label,
    displayName,
    lastSubject,
    switchedAccount,
    firstRun,
    signOutPending,
    load,
    setMode,
    saveSelfHosted,
    signIn,
    refresh,
    signOut,
    cancelSignOut,
    turnOnSync,
    answerFirstRun,
    dismissError,
    acknowledgeSwitch,
  }
})
