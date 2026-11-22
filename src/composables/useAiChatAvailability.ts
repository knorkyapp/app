import { computed, type ComputedRef } from 'vue'
import { useAiChatSettings } from '@/ai/aiChatSettings'
import { isTauri } from '@/storage'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'

/** Why the chat is not there, or that it is. */
export type AiChatState = 'desktopOnly' | 'notPro' | 'off' | 'ready'

export interface AiChatAvailability {
  /** The account may use the chat: signed in, and its plan has `ai-chat`. */
  pro: ComputedRef<boolean>
  state: ComputedRef<AiChatState>
  /** The rail shows the chat's button: the account has it and it is on. */
  shown: ComputedRef<boolean>
}

/**
 * Whether the AI chat can open here: on the desktop (the keys live in the OS
 * keychain), for an account whose plan has the `ai-chat` feature, and only
 * after the user turned it on in Settings.
 */
export function useAiChatAvailability(): AiChatAvailability {
  const account = useAccountStore()
  const plan = usePlanStore()
  const settings = useAiChatSettings()
  const desktop = isTauri()

  // a server without plans (self-hosted) answers nothing, and limits nothing
  const pro = computed(() => account.signedIn && plan.aiChat)
  const state = computed<AiChatState>(() => {
    if (!desktop) return 'desktopOnly'
    if (!pro.value) return 'notPro'
    return settings.enabled ? 'ready' : 'off'
  })
  const shown = computed(() => state.value === 'ready')
  return { pro, state, shown }
}
