import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import { __setSyncBackend } from '@/platform'
import { signedOutBackend } from '@/platform/testing/signedOutBackend'
import AccountAiAssistant from './AccountAiAssistant.vue'

let clientId = 'mcp-app'
let deviceClientId = ''
vi.mock('@/config/hosted', async (original) => ({
  ...(await original<typeof import('@/config/hosted')>()),
  mcpClientId: () => clientId,
  mcpDeviceClientId: () => deviceClientId,
}))

const ADDRESS = 'https://api.example.test/mcp'

async function mountWith(resource: string | null) {
  __setSyncBackend({ ...signedOutBackend(), mcpResource: async () => resource })
  const wrapper = mount(AccountAiAssistant)
  await flushPromises()
  return wrapper
}

describe('AccountAiAssistant', () => {
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    clientId = 'mcp-app'
    deviceClientId = ''
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('says so when the server runs without MCP', async () => {
    const wrapper = await mountWith(null)
    expect(wrapper.find('[data-test="ai-assistant"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="ai-unavailable"]').text()).toBe(
      'Your server does not offer a connection for AI assistants.',
    )
  })

  it('says so when the build knows no client ID', async () => {
    clientId = ''
    const wrapper = await mountWith(ADDRESS)
    expect(wrapper.find('[data-test="ai-assistant"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="ai-unavailable"]').exists()).toBe(true)
  })

  it('shows the address and the client ID for Claude, and how to use them', async () => {
    const wrapper = await mountWith(ADDRESS)
    const block = wrapper.find('[data-test="ai-claude"]')

    expect(block.find('h3').text()).toBe('Claude')
    const codes = block.findAll('code').map((c) => c.text())
    expect(codes).toEqual([ADDRESS, 'mcp-app'])
    expect(wrapper.find('[data-test="ai-unavailable"]').exists()).toBe(false)
    expect(block.text()).toContain('MCP address')
    expect(block.text()).toContain('Client ID')
    expect(block.text()).toContain('Settings → Connectors → Add custom connector')
  })

  it('shows no ID without a browser while the build has none', async () => {
    const wrapper = await mountWith(ADDRESS)
    expect(wrapper.find('[data-test="ai-device"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('without a browser')
  })

  it('groups everything a bot without a browser needs, and copies its ID exactly', async () => {
    deviceClientId = 'mcp-device'
    const wrapper = await mountWith(ADDRESS)
    const device = wrapper.find('[data-test="ai-device"]')

    expect(device.find('h3').text()).toBe('Your own bot, without a browser')
    expect(device.findAll('code').map((c) => c.text())).toEqual([ADDRESS, 'mcp-device'])
    expect(device.text()).toContain('you confirm the code on any device')
    // Claude's group keeps only Claude's ID: the two are never mixed.
    const claude = wrapper.find('[data-test="ai-claude"]')
    expect(claude.findAll('code').map((c) => c.text())).toEqual([ADDRESS, 'mcp-app'])

    const copy = wrapper.find('[data-test="ai-copy-device-client-id"]')
    await copy.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith('mcp-device')
    expect(copy.text()).toBe('Copied')
    expect(wrapper.find('[data-test="ai-copy-client-id"]').text()).toBe('Copy')
  })

  it('copies each value exactly, and says so', async () => {
    const wrapper = await mountWith(ADDRESS)
    const address = wrapper.find('[data-test="ai-copy-address"]')
    const id = wrapper.find('[data-test="ai-copy-client-id"]')
    expect(address.text()).toBe('Copy')

    await address.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith(ADDRESS)
    expect(address.text()).toBe('Copied')
    expect(id.text()).toBe('Copy')

    await id.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith('mcp-app')
    expect(id.text()).toBe('Copied')
  })

  it('speaks German', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountWith(ADDRESS)
    expect(wrapper.find('h3').text()).toBe('Claude')
    expect(wrapper.find('[data-test="ai-copy-address"]').text()).toBe('Kopieren')
    expect(wrapper.text()).toContain('MCP-Adresse')
  })

  it('names the ID without a browser in German', async () => {
    i18n.global.locale.value = 'de'
    deviceClientId = 'mcp-device'
    const wrapper = await mountWith(ADDRESS)
    expect(wrapper.find('[data-test="ai-device"] h3').text()).toBe('Eigener Bot, ohne Browser')
    expect(wrapper.text()).toContain('auf einem beliebigen Gerät')
  })
})
