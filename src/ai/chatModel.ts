import type { LanguageModel } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type { AiProviderId } from './providers'

/** The model the chat runs on, built for one service with the user's key. */
export function createChatModel(
  provider: AiProviderId,
  apiKey: string,
  modelId: string,
  fetch: typeof globalThis.fetch,
): LanguageModel {
  if (provider === 'anthropic') return createAnthropic({ apiKey, fetch })(modelId)
  if (provider === 'google') return createGoogleGenerativeAI({ apiKey, fetch })(modelId)
  return createOpenAI({ apiKey, fetch })(modelId)
}
