import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { getRepository, isMemoryDemo } from '@/storage'
import { useAccountStore } from '@/stores/account'

// Shared by the welcome dialog and the banner, so the dialog stays closed for
// the rest of this page load once "Try it out" was pressed. A reload asks
// again: by then everything entered is gone anyway.
const demo = ref(false)
const welcomeOpen = ref(false)
let checked: Promise<void> | null = null

/**
 * The web app signed out runs on the memory adapter: nothing it holds survives
 * a reload. This says so — a welcome dialog that offers signing in first, and a
 * banner for as long as the demo lasts. The desktop app always stores its data,
 * so it never is a demo.
 */
export function useDemoMode() {
  const account = useAccountStore()
  const router = useRouter()

  checked ??= getRepository().then(() => {
    demo.value = isMemoryDemo()
    welcomeOpen.value = demo.value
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
    tryOut: () => {
      welcomeOpen.value = false
    },
    signIn,
  }
}

/** Test-only: forget the demo check, so the next `useDemoMode()` asks again. */
export function __resetDemoMode(): void {
  demo.value = false
  welcomeOpen.value = false
  checked = null
}
