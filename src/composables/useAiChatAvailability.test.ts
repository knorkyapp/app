// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'

let desktop = true
const account = reactive({ signedIn: true })
const plan = reactive({ aiChat: true })
vi.mock('@/storage', () => ({ isTauri: () => desktop }))
vi.mock('@/stores/account', () => ({ useAccountStore: () => account }))
vi.mock('@/stores/plan', () => ({ usePlanStore: () => plan }))
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: { get: async () => null, set: async () => {} },
}))

const { useAiChatAvailability } = await import('./useAiChatAvailability')
const { useAiChatSettings } = await import('@/ai/aiChatSettings')

describe('useAiChatAvailability', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    desktop = true
    account.signedIn = true
    plan.aiChat = true
  })

  it('is ready only on the desktop, with the feature, once turned on', () => {
    const { state, shown } = useAiChatAvailability()
    expect(state.value).toBe('off')
    expect(shown.value).toBe(false)
    useAiChatSettings().enabled = true
    expect(state.value).toBe('ready')
    expect(shown.value).toBe(true)
  })

  it('needs the feature on the plan', () => {
    useAiChatSettings().enabled = true
    const { state, pro } = useAiChatAvailability()
    plan.aiChat = false
    expect(pro.value).toBe(false)
    expect(state.value).toBe('notPro')
  })

  it('needs a signed-in account and the desktop', () => {
    useAiChatSettings().enabled = true
    account.signedIn = false
    expect(useAiChatAvailability().state.value).toBe('notPro')
    desktop = false
    expect(useAiChatAvailability().state.value).toBe('desktopOnly')
  })
})
