import type { LanguageModel } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type { AiProviderId } from './providers'

/**
 * The model the chat runs on, for one service. `fetch` carries the user's key
 * to our server (aiFetch.ts); the SDK's own key header never leaves this app,
 * so it gets a stand-in.
 */
export function createChatModel(
  provider: AiProviderId,
  modelId: string,
  fetch: typeof globalThis.fetch,
): LanguageModel {
  const apiKey = 'sent-by-the-server'
  if (provider === 'anthropic') return createAnthropic({ apiKey, fetch })(modelId)
  if (provider === 'google') return createGoogleGenerativeAI({ apiKey, fetch })(modelId)
  return createOpenAI({ apiKey, fetch })(modelId)
}
