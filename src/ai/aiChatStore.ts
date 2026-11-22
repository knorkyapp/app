import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { ModelMessage } from 'ai'
import { getSecret } from '@/integrations/secrets'
import { createLogger } from '@/utils/log'
import { aiFetch } from './aiFetch'
import { useAiChatSettings } from './aiChatSettings'
import { chatErrorKey } from './chatError'
import { createChatModel } from './chatModel'
import { AI_PROVIDERS } from './providers'
import { runChatTurn } from './runChat'
import { systemPrompt } from './systemPrompt'
import { widgetTools, type IdLookups, type WidgetChange, type WidgetStore } from './widgetTools'

const log = createLogger('ai-chat')

/** One line in the chat as the panel shows it. */
export interface ChatEntry {
  id: number
  role: 'user' | 'assistant' | 'error'
  /** The text, or for an error the i18n key of its message. */
  text: string
  /** What the answer changed on the dashboard. */
  changes: WidgetChange[]
}

/** What a turn needs from the app around it. */
export interface ChatContext {
  widgets: WidgetStore
  lookups: () => IdLookups
  locale: string
  today: string
}

/**
 * The open conversation. It lives as long as the app window: closing the
 * panel keeps it, nothing of it is written to disk or synced.
 */
export const useAiChatStore = defineStore('aiChat', () => {
  const entries = ref<ChatEntry[]>([])
  const history = shallowRef<ModelMessage[]>([])
  const busy = ref(false)
  let controller: AbortController | null = null
  let nextId = 1

  function push(entry: Omit<ChatEntry, 'id'>): void {
    entries.value = [...entries.value, { ...entry, id: nextId++ }]
  }

  async function send(question: string, context: ChatContext): Promise<void> {
    const text = question.trim()
    if (!text || busy.value) return
    const settings = useAiChatSettings()
    push({ role: 'user', text, changes: [] })
    busy.value = true
    controller = new AbortController()
    const changes: WidgetChange[] = []
    try {
      const apiKey = await getSecret(AI_PROVIDERS[settings.provider].keyAccount)
      if (!apiKey) {
        push({ role: 'error', text: 'aiChat.errors.noKey', changes: [] })
        return
      }
      const turn = await runChatTurn({
        model: createChatModel(
          settings.provider,
          apiKey,
          settings.modelFor(settings.provider),
          aiFetch,
        ),
        system: systemPrompt(context.today, context.locale),
        history: history.value,
        question: text,
        tools: widgetTools(context.widgets, context.lookups, (c) => changes.push(c)),
        signal: controller.signal,
      })
      history.value = turn.history
      push({ role: 'assistant', text: turn.text, changes })
    } catch (err) {
      const key = chatErrorKey(err)
      if (key) {
        log.warn('chat turn failed', (err as Error).name)
        push({ role: 'error', text: key, changes })
      }
    } finally {
      busy.value = false
      controller = null
    }
  }

  function stop(): void {
    controller?.abort()
  }

  function clear(): void {
    stop()
    entries.value = []
    history.value = []
  }

  return { entries, busy, send, stop, clear }
})
