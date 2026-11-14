import { describe, it, expect, beforeEach, vi } from 'vitest'
import { __setSyncBackend } from '@/platform'
import { signedOutBackend } from '@/platform/testing/signedOutBackend'
import { useAiAssistantConnect } from './useAiAssistantConnect'

let clientId = 'mcp-app'
vi.mock('@/config/hosted', async (original) => ({
  ...(await original<typeof import('@/config/hosted')>()),
  mcpClientId: () => clientId,
}))

const ADDRESS = 'https://api.example.test/mcp'

function backend(mcpResource: () => Promise<string | null>) {
  const spy = vi.fn(mcpResource)
  __setSyncBackend({ ...signedOutBackend(), mcpResource: spy })
  return spy
}

describe('useAiAssistantConnect', () => {
  beforeEach(() => {
    clientId = 'mcp-app'
  })

  it('shows the address the server announces, with the client ID', async () => {
    backend(async () => ADDRESS)
    const ai = useAiAssistantConnect()
    expect(ai.visible.value).toBe(false)

    await ai.load()

    expect(ai.address.value).toBe(ADDRESS)
    expect(ai.clientId).toBe('mcp-app')
    expect(ai.visible.value).toBe(true)
  })

  it('stays hidden when the server runs without MCP, and says it has checked', async () => {
    backend(async () => null)
    const ai = useAiAssistantConnect()
    expect(ai.loaded.value).toBe(false)
    await ai.load()
    expect(ai.visible.value).toBe(false)
    expect(ai.loaded.value).toBe(true)
  })

  it('stays hidden when the build knows no client ID, and does not ask', async () => {
    clientId = ''
    const spy = backend(async () => ADDRESS)
    const ai = useAiAssistantConnect()
    await ai.load()
    expect(ai.visible.value).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it('stays hidden when the document cannot be read', async () => {
    backend(async () => {
      throw new Error('offline')
    })
    const ai = useAiAssistantConnect()
    await expect(ai.load()).resolves.toBeUndefined()
    expect(ai.address.value).toBeNull()
    expect(ai.visible.value).toBe(false)
  })
})
