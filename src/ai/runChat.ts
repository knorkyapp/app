import { generateText, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from 'ai'

/** How many model calls one question may take: tool calls plus the answer. */
export const MAX_STEPS = 10

export interface ChatTurn {
  /** The model's answer to show. */
  text: string
  /** The whole conversation after this turn, to send with the next one. */
  history: ModelMessage[]
}

/**
 * One question and its answer: the model may call the widget tools several
 * times (and fix what the validator refused) before it answers.
 */
export async function runChatTurn(options: {
  model: LanguageModel
  system: string
  history: readonly ModelMessage[]
  question: string
  tools: ToolSet
  signal?: AbortSignal
}): Promise<ChatTurn> {
  const asked: ModelMessage[] = [...options.history, { role: 'user', content: options.question }]
  const result = await generateText({
    model: options.model,
    system: options.system,
    messages: asked,
    tools: options.tools,
    stopWhen: stepCountIs(MAX_STEPS),
    abortSignal: options.signal,
  })
  return { text: result.text, history: [...asked, ...result.responseMessages] }
}
