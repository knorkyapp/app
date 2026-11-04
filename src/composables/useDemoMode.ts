import { ref } from 'vue'
import { useRouter, type Router } from 'vue-router'
import { getRepository, isMemoryDemo } from '@/storage'
import { useAccountStore } from '@/stores/account'
import { useToastsStore } from '@/stores/toasts'
import { i18n } from '@/i18n'
import { createLogger } from '@/utils/log'

const log = createLogger('demo')

// Shared by the welcome dialog and the banner, so the dialog stays closed for
// the rest of this page load once "Try it out" was pressed. A reload asks
// again: by then everything entered is gone anyway.
const demo = ref(false)
const welcomeOpen = ref(false)
/** The demo data is being written. */
const loadingDemo = ref(false)
let checked: Promise<void> | null = null

/**
 * The web app signed out runs on the memory adapter: nothing it holds survives
 * a reload. This says so — a welcome dialog that offers signing in first, and a
 * banner for as long as the demo lasts. The desktop app always stores its data,
 * so it never is a demo.
 *
 * The demo can start empty or with sample data ("Try with demo data"). The
 * website's "Demo" link opens the app with `?demo`, which skips the dialog and
 * loads the sample data at once. Signed in, `?demo` is dropped and nothing is
 * added: the data would sync into the account.
 */
export function useDemoMode() {
  const account = useAccountStore()
  const router = useRouter()

  checked ??= getRepository().then(async () => {
    demo.value = isMemoryDemo()
    const asked = await takeDemoQuery(router)
    if (demo.value && asked) await tryWithDemo()
    else welcomeOpen.value = demo.value
  })

  /** Signing in or registering; without sign-in addresses in this build, the
   *  account settings, where an own server can be set up. */
  async function signIn(screen: 'sign-in' | 'register'): Promise<void> {
    welcomeOpen.value = false
    if (!account.configured) {
      await router.push('/settings/account')
      return
    }
    await account.signIn(screen)
  }

  return {
    demo,
    welcomeOpen,
    ready: () => checked,
    loadingDemo,
    tryOut: () => {
      welcomeOpen.value = false
    },
    tryWithDemo,
    signIn,
  }
}

/** Fills the signed-out demo with the sample data; nothing anywhere else. */
async function tryWithDemo(): Promise<void> {
  welcomeOpen.value = false
  if (!isMemoryDemo() || loadingDemo.value) return
  loadingDemo.value = true
  try {
    // Loaded only now: a visit that never asks for it does not download it.
    const { loadDemoData } = await import('@/demo/loadDemoData')
    await loadDemoData()
  } catch (e) {
    log.error('could not load the demo data', e)
    useToastsStore().show({ message: i18n.global.t('demo.loadFailed') })
  } finally {
    loadingDemo.value = false
  }
}

/** Whether the address asks for the demo data (`?demo`); drops it from the
 *  address either way, so a reload does not ask again. */
async function takeDemoQuery(router: Router): Promise<boolean> {
  await router.isReady()
  const route = router.currentRoute.value
  if (!('demo' in route.query)) return false
  const query = { ...route.query }
  delete query.demo
  await router.replace({ path: route.path, query, hash: route.hash })
  return true
}

/** Test-only: forget the demo check, so the next `useDemoMode()` asks again. */
export function __resetDemoMode(): void {
  demo.value = false
  welcomeOpen.value = false
  loadingDemo.value = false
  checked = null
}
