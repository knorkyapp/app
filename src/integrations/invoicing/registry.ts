import { lexwareProvider } from '@/integrations/lexware/provider'
import { sevdeskProvider } from '@/integrations/sevdesk/provider'
import { easybillProvider } from '@/integrations/easybill/provider'
import type { Client } from '@/domain/types'
import type { InvoiceProvider, ProviderId } from './types'

/** Every invoicing tool, in the order the app offers them. */
export const PROVIDERS: readonly InvoiceProvider[] = [
  lexwareProvider,
  sevdeskProvider,
  easybillProvider,
]

export function providerFor(id: ProviderId): InvoiceProvider {
  const provider = PROVIDERS.find((p) => p.id === id)
  if (!provider) throw new Error(`unknown invoicing provider: ${id}`)
  return provider
}

/** The tools that can take `client`'s invoice: a token here, a contact there. */
export function availableProviders(
  client: Client,
  tokens: ReadonlySet<ProviderId>,
): InvoiceProvider[] {
  return PROVIDERS.filter((p) => tokens.has(p.id) && client[p.contactField])
}
