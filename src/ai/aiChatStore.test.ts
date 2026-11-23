// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { APICallError } from 'ai'
import { memoryWidgetStore, NO_LOOKUPS } from './testing'

const getSecret = vi.fn<(account: string) => Promise<string | null>>()
vi.mock('@/integrations/secrets', () => ({ getSecret: (a: string) => getSecret(a) }))
let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))
const runChatTurn = vi.fn()
vi.mock('./runChat', () => ({ runChatTurn: (o: unknown) => runChatTurn(o) }))
// The account's key store on our server: whether it holds a key.
let inAccount = false
vi.mock('@/integrations/accountApi', () => ({
  accountApi: async () => ({
    send: async () => JSON.stringify({ available: true, connected: inAccount }),
  }),
}))
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: { get: async () => null, set: async () => {} },
}))

const { useAiChatStore } = await import('./aiChatStore')

const context = () => ({
  widgets: memoryWidgetStore(),
  lookups: () => NO_LOOKUPS,
  locale: 'en',
  today: '2026-11-22',
})

describe('the AI chat store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    getSecret.mockReset()
    runChatTurn.mockReset()
    desktop = true
    inAccount = false
  })

  it('in the browser, uses the key kept in the account and never asks a keychain', async () => {
    desktop = false
    runChatTurn.mockResolvedValue({ text: 'Done.', history: [] })
    const chat = useAiChatStore()
    await chat.send('A', context())
    expect(chat.entries.at(-1)?.text).toBe('aiChat.errors.noKey')

    inAccount = true
    await chat.send('B', context())
    expect(runChatTurn).toHaveBeenCalledTimes(1)
    expect(chat.entries.at(-1)).toMatchObject({ role: 'assistant', text: 'Done.' })
    expect(getSecret).not.toHaveBeenCalled()
  })

  it('asks for a key before it calls any service', async () => {
    getSecret.mockResolvedValue(null)
    const chat = useAiChatStore()
    await chat.send('Hi', context())
    expect(getSecret).toHaveBeenCalledWith('ai-chat-anthropic')
    expect(runChatTurn).not.toHaveBeenCalled()
    expect(chat.entries.map((e) => [e.role, e.text])).toEqual([
      ['user', 'Hi'],
      ['error', 'aiChat.errors.noKey'],
    ])
    expect(chat.busy).toBe(false)
  })

  it('shows the answer and sends the history with the next question', async () => {
    getSecret.mockResolvedValue('sk')
    runChatTurn.mockResolvedValueOnce({ text: 'Done.', history: [{ role: 'user', content: 'A' }] })
    runChatTurn.mockResolvedValueOnce({ text: 'Again.', history: [] })
    const chat = useAiChatStore()
    await chat.send('A', context())
    await chat.send('B', context())
    expect(runChatTurn.mock.calls[0][0]).toMatchObject({ question: 'A', history: [] })
    expect(runChatTurn.mock.calls[1][0]).toMatchObject({
      question: 'B',
      history: [{ role: 'user', content: 'A' }],
    })
    expect(chat.entries.filter((e) => e.role === 'assistant').map((e) => e.text)).toEqual([
      'Done.',
      'Again.',
    ])
  })

  it('words a refused key, and ignores an empty question', async () => {
    getSecret.mockResolvedValue('sk')
    runChatTurn.mockRejectedValue(
      new APICallError({ message: 'no', url: 'u', requestBodyValues: {}, statusCode: 401 }),
    )
    const chat = useAiChatStore()
    await chat.send('   ', context())
    expect(chat.entries).toEqual([])
    await chat.send('Q', context())
    expect(chat.entries.at(-1)).toMatchObject({ role: 'error', text: 'aiChat.errors.key' })
  })

  it('clears the conversation', async () => {
    getSecret.mockResolvedValue(null)
    const chat = useAiChatStore()
    await chat.send('Hi', context())
    chat.clear()
    expect(chat.entries).toEqual([])
  })
})
