import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { settingKey } from '@/config/app'
import { __setSyncBackend } from '@/platform'
import { createDesktopSyncBackend } from '@/platform/desktopSyncBackend'

// These tests drive the stores against the desktop's Rust commands (`invoke`
// is mocked below), so they use the desktop's sync backend rather than the
// signed-out stand-in every test starts with.
beforeEach(() => __setSyncBackend(createDesktopSyncBackend()))

type Answer = unknown | (() => unknown)

let answers: Record<string, Answer> = {}
let calls: Array<{ cmd: string; args?: Record<string, unknown> }> = []

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args })
    const answer = answers[cmd]
    if (typeof answer === 'function') return (answer as () => unknown)()
    if (answer === undefined) throw new Error(`unexpected command: ${cmd}`)
    return answer
  }),
}))

let tauri = true
// No database here: the stores the plan counts from read nothing, quietly.
vi.mock('@/storage', () => ({
  isTauri: () => tauri,
  getRepository: async () => {
    throw new Error('no database in these tests')
  },
}))

const dropPendingBodies = vi.hoisted(() => vi.fn())
const notesWorld = vi.hoisted(() => ({ waiting: 0, hang: false }))
vi.mock('@/notes/pendingBodies', () => ({
  dropPendingBodies,
  flushAllNotes: async () => {
    calls.push({ cmd: 'flush notes' })
    if (notesWorld.hang) await new Promise(() => {})
  },
  waitingNoteCount: () => notesWorld.waiting,
}))

const HOSTED = {
  loginUrl: 'https://auth.example.com',
  clientId: 'hosted-app',
  apiUrl: 'https://api.example.com',
}
let hosted: typeof HOSTED | null = HOSTED
// Only the build-time lookup is faked. `resourceFor` is pure and is the thing
// under test in a couple of cases below, so it keeps its real behaviour.
vi.mock('@/config/hosted', async (original) => ({
  ...(await original<typeof import('@/config/hosted')>()),
  hostedConfig: () => hosted,
}))

const store: Record<string, unknown> = {}
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: {
    get: vi.fn(async (key: string) => store[key] ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      store[key] = value
    }),
  },
}))

const OFFLINE_STATUS = {
  state: 'offline' as const,
  uploading: false,
  downloading: false,
  lastSyncedAt: null,
  pending: 0,
  rejections: 0,
  message: null,
}

async function flushPromises() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

const SIGNED_IN = {
  endpoint: 'https://auth.example.com',
  subject: 'user-1',
  email: 'a@example.com',
  name: 'A',
}

function enableCalls() {
  return calls.filter((c) => c.cmd === 'sync_enable').map((c) => c.args?.choice)
}

async function freshStore() {
  const { useAccountStore } = await import('./account')
  return useAccountStore()
}

/** Stored settings as they look for somebody running their own backend. */
function selfHosted() {
  store[settingKey('sync.mode')] = 'self'
  store[settingKey('sync.loginUrl')] = 'http://localhost:3001'
  store[settingKey('sync.clientId')] = 'native-app'
  store[settingKey('sync.apiUrl')] = 'http://localhost:8080'
}

// A discard reloads the window (`window.location.reload`), which jsdom
// cannot do; every test gets a spy instead.
const originalLocation = window.location
let reload: ReturnType<typeof vi.fn>

describe('account store', () => {
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  })

  beforeEach(() => {
    reload = vi.fn()
    dropPendingBodies.mockClear()
    notesWorld.waiting = 0
    notesWorld.hang = false
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
    setActivePinia(createPinia())
    // A device that already syncs: sign-in just connects. Tests of the
    // first-run decision override `sync_prepare`.
    answers = {
      auth_status: null,
      sync_prepare: { alreadyEnabled: true, localRows: 0, serverHasData: false },
      sync_enable: null,
      sync_disable: null,
    }
    calls = []
    tauri = true
    hosted = HOSTED
    for (const key of Object.keys(store)) delete store[key]
  })

  /**
   * The point of the two tiers: somebody who just installed the app has
   * nothing to fill in, and can sign in immediately.
   */
  it('is ready to sign in with nothing configured, using the built-in service', async () => {
    const account = await freshStore()

    await account.load()

    expect(account.mode).toBe('hosted')
    expect(account.configured).toBe(true)
    expect(account.effective.loginUrl).toBe('https://auth.example.com')
  })

  it('signs in against the built-in service', async () => {
    answers.auth_sign_in = SIGNED_IN
    const account = await freshStore()
    await account.load()

    await account.signIn()

    expect(calls.find((c) => c.cmd === 'auth_sign_in')?.args).toEqual({
      config: {
        endpoint: 'https://auth.example.com',
        clientId: 'hosted-app',
        resource: 'https://api.example.com',
        apiUrl: 'https://api.example.com',
      },
      screen: 'sign-in',
    })
  })

  it('uses the self-hosted addresses once that mode is chosen', async () => {
    selfHosted()
    answers.auth_sign_in = { ...SIGNED_IN, endpoint: 'http://localhost:3001' }
    const account = await freshStore()
    await account.load()

    expect(account.mode).toBe('self')
    await account.signIn()

    expect(calls.find((c) => c.cmd === 'auth_sign_in')?.args).toEqual({
      config: {
        endpoint: 'http://localhost:3001',
        clientId: 'native-app',
        // Derived from the data server, not asked for separately.
        resource: 'http://localhost:8080',
        apiUrl: 'http://localhost:8080',
      },
      screen: 'sign-in',
    })
  })

  /**
   * The resource indicator is the data server's own address, so it is
   * derived rather than asked for: two fields that must match invite a
   * mismatch, and a support question every time.
   */
  it('derives the API resource from the data server address', async () => {
    selfHosted()
    const account = await freshStore()
    await account.load()

    expect(account.effective.resource).toBe('http://localhost:8080')
  })

  /**
   * An audience is compared as an exact string, so a trailing slash would be a
   * different audience and the token would be rejected — with an error that
   * says nothing about slashes.
   */
  it('strips a trailing slash from the derived resource', async () => {
    const account = await freshStore()
    await account.load()
    await account.saveSelfHosted({
      loginUrl: 'http://localhost:3001',
      clientId: 'native-app',
      apiUrl: 'http://localhost:8080///',
    })
    await account.setMode('self')

    expect(account.effective.resource).toBe('http://localhost:8080')
  })

  /**
   * A build compiled without hosted addresses must not offer a button that
   * points nowhere. It falls to self-hosted whatever was stored.
   */
  it('falls back to self-hosted when the build has no service address', async () => {
    hosted = null
    const account = await freshStore()

    await account.load()

    expect(account.hostedAvailable).toBe(false)
    expect(account.mode).toBe('self')
    expect(account.configured).toBe(false)
  })

  it('refuses to switch to hosted mode in a build that has no service address', async () => {
    hosted = null
    const account = await freshStore()
    await account.load()

    await account.setMode('hosted')

    expect(account.mode).toBe('self')
  })

  it('saving self-hosted details switches to that mode and persists them', async () => {
    const account = await freshStore()
    await account.load()

    await account.saveSelfHosted({
      loginUrl: '  http://localhost:3001 ',
      clientId: ' native-app ',
      apiUrl: ' http://localhost:8080 ',
    })
    await account.setMode('self')

    expect(store[settingKey('sync.loginUrl')]).toBe('http://localhost:3001')
    expect(store[settingKey('sync.apiUrl')]).toBe('http://localhost:8080')
    expect(store[settingKey('sync.mode')]).toBe('self')
    expect(account.effective.loginUrl).toBe('http://localhost:3001')
  })

  /** Switching back must use the built-in addresses, not the typed ones. */
  it('switching back to the built-in service ignores the self-hosted fields', async () => {
    selfHosted()
    const account = await freshStore()
    await account.load()
    expect(account.effective.loginUrl).toBe('http://localhost:3001')

    await account.setMode('hosted')

    expect(account.effective.loginUrl).toBe('https://auth.example.com')
    expect(account.effective.apiUrl).toBe('https://api.example.com')
  })

  it('self-hosted mode is not ready until the fields are filled in', async () => {
    store[settingKey('sync.mode')] = 'self'
    const account = await freshStore()

    await account.load()

    expect(account.configured).toBe(false)
  })

  it('reports an existing session on load', async () => {
    answers.auth_status = SIGNED_IN
    const account = await freshStore()

    await account.load()

    expect(account.signedIn).toBe(true)
    expect(account.label).toBe('a@example.com')
  })

  it('falls back through email, name and subject for the label', async () => {
    answers.auth_status = { ...SIGNED_IN, email: null }
    const account = await freshStore()
    await account.load()
    expect(account.label).toBe('A')

    // A new pinia, not just a new `useAccountStore()` call: the same pinia
    // hands back the same store, whose `load` has already run and returns
    // early — which would make this assertion pass for the wrong reason.
    setActivePinia(createPinia())
    answers.auth_status = { ...SIGNED_IN, email: null, name: null }
    const other = await freshStore()
    await other.load()
    expect(other.label).toBe('user-1')
  })

  /**
   * A browser tab has no loopback listener and no credential store, so the
   * whole flow is unavailable — and must present as unavailable rather than
   * as a sign-in that fails when clicked.
   */
  it('finishes a sign-in the web app came back from, on load', async () => {
    const backend = createDesktopSyncBackend()
    __setSyncBackend({ ...backend, completedSignIn: async () => SIGNED_IN })
    const account = await freshStore()

    await account.load()

    expect(account.signedIn).toBe(true)
    expect(account.lastSubject).toBe('user-1')
    // and the first sync started, as after a sign-in on the desktop
    expect(calls.map((c) => c.cmd)).toContain('sync_prepare')
  })

  it('shows why a sign-in the web app came back from failed', async () => {
    const backend = createDesktopSyncBackend()
    __setSyncBackend({
      ...backend,
      completedSignIn: async () => {
        throw new Error('the sign-in redirect did not match this attempt')
      },
    })
    const account = await freshStore()

    await account.load()

    expect(account.signedIn).toBe(false)
    expect(account.error).toContain('did not match this attempt')
  })

  it('treats an unreadable credential store as signed out rather than failing to load', async () => {
    answers.auth_status = () => {
      throw new Error('the credential store failed: locked')
    }
    const account = await freshStore()

    await account.load()

    expect(account.signedIn).toBe(false)
  })

  it('signs in and keeps the resulting account', async () => {
    answers.auth_sign_in = SIGNED_IN
    const account = await freshStore()
    await account.load()

    await account.signIn()

    expect(account.signedIn).toBe(true)
    expect(account.error).toBeNull()
  })

  /**
   * Someone already signed in who tries to sign in again and hits an error
   * must not be silently signed out by it.
   */
  it('a failed sign-in keeps the session that was already there', async () => {
    answers.auth_status = SIGNED_IN
    answers.auth_sign_in = () => {
      throw new Error('the sign-in was not completed in time')
    }
    const account = await freshStore()
    await account.load()

    await account.signIn()

    expect(account.signedIn).toBe(true)
    expect(account.error).toContain('not completed in time')
  })

  it('signs out and forgets the account', async () => {
    answers.auth_status = SIGNED_IN
    answers.auth_sign_out = null
    const account = await freshStore()
    await account.load()

    await account.signOut()

    expect(account.signedIn).toBe(false)
  })

  /**
   * The credential store is cleared by Rust whether or not revocation
   * succeeded, so the UI must agree: this machine is signed out.
   */
  it('signs out locally even when revoking the token fails', async () => {
    answers.auth_status = SIGNED_IN
    answers.auth_sign_out = () => {
      throw new Error('could not reach the sign-in server: connection refused')
    }
    const account = await freshStore()
    await account.load()

    await account.signOut()

    expect(account.signedIn).toBe(false)
  })

  it('refreshing keeps the account when the server still knows it', async () => {
    answers.auth_status = SIGNED_IN
    answers.auth_refresh = SIGNED_IN
    const account = await freshStore()
    await account.load()

    await account.refresh()

    expect(account.signedIn).toBe(true)
  })

  /**
   * The distinction that matters most in this store. A refusal means the
   * server has forgotten the session; being offline means nothing of the
   * sort. Collapsing the two would sign people out every time their train
   * went into a tunnel.
   */
  it('a refused refresh signs out, a network failure does not', async () => {
    answers.auth_status = SIGNED_IN
    answers.auth_refresh = () => {
      throw new Error('could not reach the sign-in server: connection refused')
    }
    const offline = await freshStore()
    await offline.load()

    await offline.refresh()
    expect(offline.signedIn).toBe(true)

    setActivePinia(createPinia())
    answers.auth_refresh = () => {
      throw new Error('the sign-in server refused: invalid_grant')
    }
    const refused = await freshStore()
    await refused.load()

    await refused.refresh()
    expect(refused.signedIn).toBe(false)
  })

  it('does not refresh when nobody is signed in', async () => {
    const account = await freshStore()
    await account.load()

    await account.refresh()

    expect(calls.some((c) => c.cmd === 'auth_refresh')).toBe(false)
  })

  /**
   * Switching account must clear the local database first: the previous
   * account's rows are rejected by the server's ownership check, permanently
   * and per operation, which wedges the upload queue.
   */
  it('warns when a different account signs in on this machine', async () => {
    store[settingKey('sync.lastSubject')] = 'user-1'
    answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
    const account = await freshStore()
    await account.load()

    await account.signIn()

    expect(account.switchedAccount).toEqual({ previous: 'user-1', current: 'user-2' })
    expect(account.signedIn).toBe(true)
  })

  it('does not warn when the same account signs in again', async () => {
    store[settingKey('sync.lastSubject')] = 'user-1'
    answers.auth_sign_in = SIGNED_IN
    const account = await freshStore()
    await account.load()

    await account.signIn()

    expect(account.switchedAccount).toBeNull()
  })

  it('does not warn on the very first sign-in, when there is nobody to switch from', async () => {
    answers.auth_sign_in = SIGNED_IN
    const account = await freshStore()
    await account.load()

    await account.signIn()

    expect(account.switchedAccount).toBeNull()
    expect(store[settingKey('sync.lastSubject')]).toBe('user-1')
  })

  /**
   * Recorded outside the credential store on purpose: sign-out clears that,
   * and the whole point is to still know who was here when the *next* person
   * signs in.
   */
  it('remembers who signed in, across a sign-out', async () => {
    answers.auth_sign_in = SIGNED_IN
    answers.auth_sign_out = null
    const account = await freshStore()
    await account.load()
    await account.signIn()

    await account.signOut()

    expect(store[settingKey('sync.lastSubject')]).toBe('user-1')

    setActivePinia(createPinia())
    answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
    const next = await freshStore()
    await next.load()
    await next.signIn()

    expect(next.switchedAccount).toEqual({ previous: 'user-1', current: 'user-2' })
  })

  it('the switch warning can be acknowledged', async () => {
    store[settingKey('sync.lastSubject')] = 'user-1'
    answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
    const account = await freshStore()
    await account.load()
    await account.signIn()

    account.acknowledgeSwitch()

    expect(account.switchedAccount).toBeNull()
  })

  it('an error can be dismissed', async () => {
    answers.auth_sign_in = () => {
      throw new Error('nope')
    }
    const account = await freshStore()
    await account.load()
    await account.signIn()
    expect(account.error).not.toBeNull()

    account.dismissError()

    expect(account.error).toBeNull()
  })

  describe('a session refused in the background', () => {
    it('is noticed once sync says it needs a sign-in', async () => {
      answers.auth_status = SIGNED_IN
      const account = await freshStore()
      await account.load()
      expect(account.signedIn).toBe(true)
      const { useSyncStore } = await import('./sync')
      const sync = useSyncStore()
      answers.auth_status = null
      const statusCalls = () => calls.filter((c) => c.cmd === 'auth_status').length
      const before = statusCalls()

      sync.status = { ...OFFLINE_STATUS, state: 'offline' }
      await flushPromises()
      expect(statusCalls()).toBe(before)

      sync.status = { ...OFFLINE_STATUS, state: 'signin' }
      await flushPromises()

      expect(statusCalls()).toBe(before + 1)
      expect(account.signedIn).toBe(false)
    })

    it('makes the next sign-in a switch that discards the previous account’s sync', async () => {
      store[settingKey('sync.lastSubject')] = 'user-1'
      answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
      answers.sync_prepare = { alreadyEnabled: true, localRows: 0, serverHasData: true }
      const account = await freshStore()
      await account.load()

      await account.signIn()

      expect(calls.filter((c) => c.cmd === 'sync_enable').map((c) => c.args?.choice)).toEqual([
        'discard',
      ])
    })
  })

  describe('sync that belongs to another account', () => {
    it('names the previous owner by the email it signed in with', async () => {
      answers.auth_sign_in = SIGNED_IN
      const first = await freshStore()
      await first.load()
      await first.signIn() // user-1, a@example.com, remembered
      setActivePinia(createPinia())
      answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2', email: 'b@example.com' }
      answers.sync_prepare = {
        alreadyEnabled: true,
        localRows: 4,
        serverHasData: true,
        switchedFrom: 'user-1',
      }
      const account = await freshStore()
      await account.load()

      await account.signIn()

      expect(account.firstRun).toEqual({ switchedFrom: 'a@example.com' })

      // And after a relaunch, from the status Rust publishes.
      setActivePinia(createPinia())
      answers.auth_status = { ...SIGNED_IN, subject: 'user-2' }
      const relaunched = await freshStore()
      await relaunched.load()
      const { useSyncStore } = await import('./sync')
      useSyncStore().status = { ...OFFLINE_STATUS, state: 'switched', message: 'user-1' }
      await flushPromises()
      expect(relaunched.firstRun).toEqual({ switchedFrom: 'a@example.com' })
    })

    it('asks the switch question when a relaunch finds it', async () => {
      answers.auth_status = { ...SIGNED_IN, subject: 'user-2' }
      const account = await freshStore()
      await account.load()
      const { useSyncStore } = await import('./sync')

      useSyncStore().status = { ...OFFLINE_STATUS, state: 'switched', message: 'user-1' }
      await flushPromises()

      expect(account.firstRun).toEqual({ switchedFrom: 'user-1' })
      expect(calls.filter((c) => c.cmd === 'sync_enable')).toEqual([])
    })

    it('treats Rust’s record of it as a switch on Turn on sync', async () => {
      answers.auth_status = { ...SIGNED_IN, subject: 'user-2' }
      answers.sync_prepare = {
        alreadyEnabled: true,
        localRows: 4,
        serverHasData: true,
        switchedFrom: 'user-1',
      }
      const account = await freshStore()
      await account.load()

      await account.turnOnSync()

      expect(account.firstRun).toEqual({ switchedFrom: 'user-1' })
      expect(calls.filter((c) => c.cmd === 'sync_enable')).toEqual([])
    })
  })

  describe('the first sync after sign-in', () => {
    it.each([
      // [alreadyEnabled, localRows, serverHasData, switched, decision]
      [true, 5, true, false, 'connect'],
      // The previous account's sync is still on (its session was refused in
      // the background): its rows and queue must not become this account's.
      [true, 5, true, true, 'ask'],
      [true, 5, false, true, 'ask'],
      [true, 0, false, true, 'discard'],
      // The lone untouched default counts as zero: never a question.
      [false, 0, true, false, 'discard'],
      [false, 0, false, false, 'upload'],
      [false, 0, true, true, 'discard'],
      // The previous account's untouched default is still not this one's.
      [false, 0, false, true, 'discard'],
      [false, 3, true, false, 'ask'],
      [false, 3, false, false, 'upload'],
      // Somebody else's rows cannot be uploaded to this account.
      [false, 3, false, true, 'ask'],
      [false, 3, true, true, 'ask'],
    ] as const)(
      'alreadyEnabled=%s localRows=%s serverHasData=%s switched=%s → %s',
      async (alreadyEnabled, localRows, serverHasData, switched, decision) => {
        const { decideFirstRun } = await import('./account')
        expect(
          decideFirstRun(
            { alreadyEnabled, localRows, serverHasData, switchedFrom: null },
            switched,
          ),
        ).toBe(decision)
      },
    )

    describe('a discard reloads the app', () => {
      it('after the automatic discard', async () => {
        answers.auth_sign_in = SIGNED_IN
        answers.sync_prepare = { alreadyEnabled: false, localRows: 0, serverHasData: true }
        const account = await freshStore()
        await account.load()

        await account.signIn()

        expect(enableCalls()).toEqual(['discard'])
        expect(dropPendingBodies).toHaveBeenCalledOnce()
        expect(reload).toHaveBeenCalledOnce()
      })

      it('after the discard chosen in the dialog', async () => {
        answers.auth_sign_in = SIGNED_IN
        answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
        const account = await freshStore()
        await account.load()
        await account.signIn()
        expect(reload).not.toHaveBeenCalled()

        await account.answerFirstRun('discard')

        expect(reload).toHaveBeenCalledOnce()
      })

      it('not when the discard failed', async () => {
        answers.auth_sign_in = SIGNED_IN
        answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
        answers.sync_enable = () => {
          throw new Error('the sync server could not be reached')
        }
        const account = await freshStore()
        await account.load()
        await account.signIn()

        await account.answerFirstRun('discard')

        expect(dropPendingBodies).not.toHaveBeenCalled()
        expect(reload).not.toHaveBeenCalled()
        expect(account.error).toContain('could not be reached')
      })

      it.each([
        [{ alreadyEnabled: true, localRows: 3, serverHasData: true }, 'connect'],
        [{ alreadyEnabled: false, localRows: 0, serverHasData: false }, 'upload'],
        [{ alreadyEnabled: false, localRows: 3, serverHasData: false }, 'upload'],
      ])('never after %o (%s)', async (prepared, choice) => {
        answers.auth_sign_in = SIGNED_IN
        answers.sync_prepare = prepared
        const account = await freshStore()
        await account.load()

        await account.signIn()

        expect(enableCalls()).toEqual([choice])
        expect(reload).not.toHaveBeenCalled()
      })

      it('never after an upload chosen in the dialog', async () => {
        answers.auth_sign_in = SIGNED_IN
        answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
        const account = await freshStore()
        await account.load()
        await account.signIn()

        await account.answerFirstRun('upload')

        expect(reload).not.toHaveBeenCalled()
      })
    })

    it('connects a device that already syncs', async () => {
      answers.auth_sign_in = SIGNED_IN
      const account = await freshStore()
      await account.load()

      await account.signIn()

      expect(calls.map((c) => c.cmd)).toContain('sync_prepare')
      expect(enableCalls()).toEqual(['connect'])
      expect(account.firstRun).toBeNull()
    })

    it('asks, without enabling anything, when both sides have data', async () => {
      answers.auth_sign_in = SIGNED_IN
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const account = await freshStore()
      await account.load()

      await account.signIn()

      expect(account.firstRun).toEqual({ switchedFrom: null })
      expect(enableCalls()).toEqual([])
      expect(account.busy).toBe(false)
    })

    it('names the previous account when a different one signed in', async () => {
      store[settingKey('sync.lastSubject')] = 'user-1'
      answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: false }
      const account = await freshStore()
      await account.load()

      await account.signIn()

      expect(account.firstRun).toEqual({ switchedFrom: 'user-1' })
      expect(enableCalls()).toEqual([])
    })

    it('discards on the answer, and the switch warning goes with the data', async () => {
      store[settingKey('sync.lastSubject')] = 'user-1'
      answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const account = await freshStore()
      await account.load()
      await account.signIn()

      await account.answerFirstRun('discard')

      expect(enableCalls()).toEqual(['discard'])
      expect(account.firstRun).toBeNull()
      expect(account.switchedAccount).toBeNull()
    })

    it('uploads on the answer when both sides have data', async () => {
      answers.auth_sign_in = SIGNED_IN
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const account = await freshStore()
      await account.load()
      await account.signIn()

      await account.answerFirstRun('upload')

      expect(enableCalls()).toEqual(['upload'])
      expect(account.firstRun).toBeNull()
    })

    it('uploads nothing while the plan holds it back', async () => {
      answers.auth_sign_in = SIGNED_IN
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const account = await freshStore()
      const { usePlanStore } = await import('./plan')
      const plan = usePlanStore()
      const fits = vi.fn(async () => false)
      plan.fitsBeforeUpload = fits
      await account.load()
      await account.signIn()

      await account.answerFirstRun('upload')

      expect(fits).toHaveBeenCalledOnce()
      expect(enableCalls()).toEqual([])
    })

    it('will not upload another account’s data, even if asked to', async () => {
      store[settingKey('sync.lastSubject')] = 'user-1'
      answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const account = await freshStore()
      await account.load()
      await account.signIn()

      await account.answerFirstRun('upload')

      expect(enableCalls()).toEqual([])
      expect(account.firstRun).toEqual({ switchedFrom: 'user-1' })
    })

    it('cancel stays signed in and syncs nothing', async () => {
      answers.auth_sign_in = SIGNED_IN
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const account = await freshStore()
      await account.load()
      await account.signIn()

      await account.answerFirstRun(null)

      expect(enableCalls()).toEqual([])
      expect(account.firstRun).toBeNull()
      expect(account.signedIn).toBe(true)
    })

    it('a failed prepare stays signed in and says why', async () => {
      answers.auth_sign_in = SIGNED_IN
      answers.sync_prepare = () => {
        throw new Error('the sync server could not be reached')
      }
      const account = await freshStore()
      await account.load()

      await account.signIn()

      expect(account.signedIn).toBe(true)
      expect(account.error).toContain('could not be reached')
    })

    it('turning sync on later runs the same decision', async () => {
      answers.auth_status = SIGNED_IN
      answers.sync_prepare = { alreadyEnabled: false, localRows: 0, serverHasData: true }
      const account = await freshStore()
      await account.load()

      await account.turnOnSync()

      expect(enableCalls()).toEqual(['discard'])
    })
  })

  describe('a first upload held back for the plan', () => {
    const BLOCKED = settingKey('plan.blockedUpload')

    async function heldBack() {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      const account = await freshStore()
      await account.load()
      const { usePlanStore } = await import('./plan')
      const plan = usePlanStore()
      // as a relaunch finds it: the setting is kept, the window's state is not
      store[BLOCKED] = { subject: SIGNED_IN.subject }
      return { account, plan }
    }

    it('is forgotten once the sync starts another way', async () => {
      const { account, plan } = await heldBack()
      plan.blockedUpload = { kinds: ['workspace'], resume: async () => {}, subject: 'user-1' }

      await account.turnOnSync() // the device already syncs: it connects

      expect(enableCalls()).toEqual(['connect'])
      expect(store[BLOCKED]).toBeNull()
      expect(plan.blockedUpload).toBeNull()
    })

    it('is forgotten on signing out', async () => {
      const { account } = await heldBack()

      await account.signOut()

      expect(account.signedIn).toBe(false)
      expect(store[BLOCKED]).toBeNull()
    })
  })

  describe('the sign-out guard', () => {
    it('stops sync before signing out', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      const account = await freshStore()
      await account.load()

      await account.signOut()

      const cmds = calls.map((c) => c.cmd)
      expect(cmds.indexOf('sync_disable')).toBeGreaterThan(-1)
      expect(cmds.indexOf('sync_disable')).toBeLessThan(cmds.indexOf('auth_sign_out'))
      expect(calls.find((c) => c.cmd === 'sync_disable')?.args).toEqual({ force: false })
      expect(account.signedIn).toBe(false)
    })

    it('saves open notes first, so the guard sees their text', async () => {
      answers.auth_status = SIGNED_IN
      answers.sync_disable = () => {
        throw 'PENDING:1'
      }
      const account = await freshStore()
      await account.load()

      await account.signOut()

      const cmds = calls.map((c) => c.cmd)
      expect(cmds.indexOf('flush notes')).toBeGreaterThan(-1)
      expect(cmds.indexOf('flush notes')).toBeLessThan(cmds.indexOf('sync_disable'))
      expect(account.signOutPending).toBe(1)
    })

    it('counts note texts that could not be saved as waiting changes', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      notesWorld.waiting = 2
      const account = await freshStore()
      await account.load()

      await account.signOut()

      expect(account.signOutPending).toBe(2)
      expect(account.signedIn).toBe(true)
      expect(calls.some((c) => c.cmd === 'sync_disable')).toBe(false)

      await account.signOut(true)
      expect(account.signedIn).toBe(false)
    })

    it('a note save that never ends shows the guard after 3 s, and a forced sign-out goes through', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      const account = await freshStore()
      await account.load()
      vi.useFakeTimers()
      try {
        notesWorld.hang = true
        notesWorld.waiting = 1
        const signingOut = account.signOut()
        await vi.advanceTimersByTimeAsync(3_000)
        await signingOut
        expect(account.signOutPending).toBe(1)
        expect(account.busy).toBe(false)

        const forced = account.signOut(true)
        await vi.advanceTimersByTimeAsync(3_000)
        await forced
        expect(account.signedIn).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    }, 10_000)

    it('stays signed in and reports the waiting changes', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      answers.sync_disable = () => {
        throw 'PENDING:3'
      }
      const account = await freshStore()
      await account.load()

      await account.signOut()

      expect(account.signOutPending).toBe(3)
      expect(account.signedIn).toBe(true)
      expect(account.error).toBeNull()
      expect(calls.some((c) => c.cmd === 'auth_sign_out')).toBe(false)
    })

    it('signs out anyway when forced', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      answers.sync_disable = () => {
        throw 'PENDING:3'
      }
      const account = await freshStore()
      await account.load()
      await account.signOut()

      answers.sync_disable = null
      await account.signOut(true)

      expect(calls.filter((c) => c.cmd === 'sync_disable').map((c) => c.args)).toEqual([
        { force: false },
        { force: true },
      ])
      expect(account.signOutPending).toBeNull()
      expect(account.signedIn).toBe(false)
    })

    it('does not sign out when stopping sync fails for another reason', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      answers.sync_disable = () => {
        throw new Error('database is locked')
      }
      const account = await freshStore()
      await account.load()

      await account.signOut()

      expect(account.signedIn).toBe(true)
      expect(account.signOutPending).toBeNull()
      expect(account.error).toContain('database is locked')
    })

    it('the guard can be closed without signing out', async () => {
      answers.auth_status = SIGNED_IN
      answers.sync_disable = () => {
        throw 'PENDING:1'
      }
      const account = await freshStore()
      await account.load()
      await account.signOut()

      account.cancelSignOut()

      expect(account.signOutPending).toBeNull()
      expect(account.signedIn).toBe(true)
    })
  })
})
