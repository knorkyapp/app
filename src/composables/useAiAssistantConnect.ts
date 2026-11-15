import { computed, ref } from 'vue'
import { mcpClientId, mcpDeviceClientId } from '@/config/hosted'
import { getSyncBackend } from '@/platform'

/**
 * What Settings → Account → AI assistants shows for connecting an AI assistant: the MCP
 * address the data server announces in its public metadata document, the
 * client ID the assistant signs in with, and, when the build has one, the
 * client ID for signing in without a browser (`deviceClientId`, empty if none). Visible only when both are known, so
 * nothing half-working shows on a server without MCP, or in a build that has
 * no client ID yet.
 */
export function useAiAssistantConnect() {
  const address = ref<string | null>(null)
  const clientId = mcpClientId()
  const deviceClientId = mcpDeviceClientId()
  const visible = computed(() => address.value !== null && clientId !== '')
  /** True once it is known whether the block shows, either way. */
  const loaded = ref(false)

  /** Asks the data server for the address; never throws. */
  async function load(): Promise<void> {
    // Without a client ID the block stays hidden whatever the server says.
    if (clientId === '') {
      loaded.value = true
      return
    }
    try {
      address.value = await (await getSyncBackend()).mcpResource()
    } catch {
      // Offline, or the server could not answer: the block just stays hidden.
      // Nothing else on the page depends on it.
      address.value = null
    }
    loaded.value = true
  }

  return { address, clientId, deviceClientId, visible, loaded, load }
}
