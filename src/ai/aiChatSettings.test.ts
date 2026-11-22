// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

const stored = new Map<string, unknown>()
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: {
    get: async (key: string) => stored.get(key) ?? null,
    set: async (key: string, value: unknown) => void stored.set(key, value),
  },
}))

const { useAiChatSettings } = await import('./aiChatSettings')
const { AI_PROVIDERS } = await import('./providers')

const key = (name: string) => [...stored.keys()].find((k) => k.endsWith(`.${name}`))

describe('AI chat settings', () => {
  beforeEach(() => {
    stored.clear()
    setActivePinia(createPinia())
  })

  it('is off until the user turns it on', async () => {
    const settings = useAiChatSettings()
    await settings.load()
    expect(settings.enabled).toBe(false)
    settings.enabled = true
    await nextTick()
    expect(stored.get(key('aiChatEnabled')!)).toBe(true)
  })

  it('keeps only a changed model, and drops one that is no model name', async () => {
    const settings = useAiChatSettings()
    await settings.load()
    settings.setModel('openai', 'gpt-custom')
    expect(settings.modelFor('openai')).toBe('gpt-custom')
    settings.setModel('openai', 'two words')
    expect(settings.modelFor('openai')).toBe('gpt-custom')
    settings.setModel('openai', '')
    expect(settings.modelFor('openai')).toBe(AI_PROVIDERS.openai.defaultModel)
    expect(settings.models).toEqual({})
  })

  it('ignores stored values it does not know', async () => {
    const first = useAiChatSettings()
    await first.load()
    first.provider = 'google'
    first.setModel('anthropic', 'claude-x')
    await nextTick()
    stored.set(key('aiChatModels')!, { anthropic: 'claude-x', mistral: 'm', openai: 'bad name' })

    setActivePinia(createPinia())
    const again = useAiChatSettings()
    await again.load()
    expect(again.provider).toBe('google')
    expect(again.models).toEqual({ anthropic: 'claude-x' })
  })
})
