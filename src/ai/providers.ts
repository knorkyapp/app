// The AI services the chat can talk to. No library code here: settings read
// this list at the app's start. The models are built in chatModel.ts, through
// one library (the AI SDK), so adding a service is one entry here, one case
// there, plus its paths in the server's forwarding
// (server/src/routes/integrations/ai.rs): every request goes through our
// server, never straight to the service. The user brings their own key
// (aiKeys.ts: the OS keychain under `keyAccount`, or sealed in the account on
// our server); the server sends it only to that service.

export const AI_PROVIDER_IDS = ['anthropic', 'openai', 'google'] as const
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number]

export interface AiProvider {
  id: AiProviderId
  /** The service's own name: not translated. */
  name: string
  /** The OS credential-store account the key is kept under. */
  keyAccount: string
  /** Where the user gets a key. */
  keyUrl: string
  /** Asked for the key's check: lists the models, costs nothing. */
  checkUrl: string
  defaultModel: string
}

export const AI_PROVIDERS: Record<AiProviderId, AiProvider> = {
  anthropic: {
    id: 'anthropic',
    name: 'Claude (Anthropic)',
    keyAccount: 'ai-chat-anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    checkUrl: 'https://api.anthropic.com/v1/models?limit=1',
    defaultModel: 'claude-sonnet-5-5',
  },
  openai: {
    id: 'openai',
    name: 'ChatGPT (OpenAI)',
    keyAccount: 'ai-chat-openai',
    keyUrl: 'https://platform.openai.com/api-keys',
    checkUrl: 'https://api.openai.com/v1/models',
    defaultModel: 'gpt-6.1-terra',
  },
  google: {
    id: 'google',
    name: 'Gemini (Google)',
    keyAccount: 'ai-chat-google',
    keyUrl: 'https://aistudio.google.com/apikey',
    checkUrl: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
    defaultModel: 'gemini-pro-latest',
  },
}

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && (AI_PROVIDER_IDS as readonly string[]).includes(value)
}
