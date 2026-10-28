import { lexwareProvider } from '@/integrations/lexware/provider'
import { sevdeskProvider } from '@/integrations/sevdesk/provider'
import { easybillProvider } from '@/integrations/easybill/provider'
import type { Client } from '@/domain/types'
import { featureEnabled } from '@/config/features'
import type { InvoiceProvider, ProviderId } from './types'

/** Every invoicing tool this build knows, in the order the app offers them. */
const ALL_PROVIDERS: readonly InvoiceProvider[] = [
  lexwareProvider,
  sevdeskProvider,
  easybillProvider,
]

/**
 * The tools the app offers: Lexware Office, and sevDesk and easybill while
 * the `invoiceTools` feature is switched on.
 */
export function offeredProviders(): InvoiceProvider[] {
  return ALL_PROVIDERS.filter((p) => p.id === 'lexware' || featureEnabled('invoiceTools'))
}

export function providerFor(id: ProviderId): InvoiceProvider {
  // every tool, offered or not: an invoice may have been sent there before
  const provider = ALL_PROVIDERS.find((p) => p.id === id)
  if (!provider) throw new Error(`unknown invoicing provider: ${id}`)
  return provider
}

/** The tools that can take `client`'s invoice: a token here, a contact there. */
export function availableProviders(
  client: Client,
  tokens: ReadonlySet<ProviderId>,
): InvoiceProvider[] {
  return offeredProviders().filter((p) => tokens.has(p.id) && client[p.contactField])
}
