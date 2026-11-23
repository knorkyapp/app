import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { settingKey } from '@/config/app'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { AI_PROVIDERS, isAiProviderId, type AiProviderId } from './providers'

const ENABLED_KEY = settingKey('aiChatEnabled')
const PROVIDER_KEY = settingKey('aiChatProvider')
const MODELS_KEY = settingKey('aiChatModels')

/** A model name as a person types it: no spaces, a sane length. */
export function isModelName(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.:/-]{1,100}$/.test(value)
}

/**
 * The AI chat's settings on this computer. Off until the user turns it on;
 * the keys themselves are in the OS keychain, never here.
 */
export const useAiChatSettings = defineStore('aiChatSettings', () => {
  const enabled = ref(false)
  const provider = ref<AiProviderId>('anthropic')
  /** Only the models the user changed; the rest use the provider's default. */
  const models = ref<Partial<Record<AiProviderId, string>>>({})
  const loaded = ref(false)

  function modelFor(id: AiProviderId): string {
    return models.value[id] ?? AI_PROVIDERS[id].defaultModel
  }

  function setModel(id: AiProviderId, name: string): void {
    const trimmed = name.trim()
    const next = { ...models.value }
    if (trimmed === '' || trimmed === AI_PROVIDERS[id].defaultModel) delete next[id]
    else if (isModelName(trimmed)) next[id] = trimmed
    else return
    models.value = next
  }

  async function load(): Promise<void> {
    const on = await settingsPersistence.get<boolean>(ENABLED_KEY)
    if (typeof on === 'boolean') enabled.value = on
    const chosen = await settingsPersistence.get<string>(PROVIDER_KEY)
    if (isAiProviderId(chosen)) provider.value = chosen
    const stored = await settingsPersistence.get<Record<string, unknown>>(MODELS_KEY)
    if (stored && typeof stored === 'object') {
      const next: Partial<Record<AiProviderId, string>> = {}
      for (const [id, name] of Object.entries(stored)) {
        if (isAiProviderId(id) && isModelName(name)) next[id] = name
      }
      models.value = next
    }
    loaded.value = true
  }

  watch(enabled, (v) => {
    if (loaded.value) void settingsPersistence.set(ENABLED_KEY, v)
  })
  watch(provider, (v) => {
    if (loaded.value) void settingsPersistence.set(PROVIDER_KEY, v)
  })
  watch(models, (v) => {
    if (loaded.value) void settingsPersistence.set(MODELS_KEY, v)
  })

  return { enabled, provider, models, loaded, load, modelFor, setModel }
})
