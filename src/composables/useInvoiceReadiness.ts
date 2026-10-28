import { ref } from 'vue'
import type { TaxRequirement } from '@/integrations/lexware/profile'
import { offeredProviders } from '@/integrations/invoicing/registry'
import type { InvoiceProvider, ProviderId } from '@/integrations/invoicing/types'
import { getSecret, SecretUnavailableError } from '@/integrations/secrets'

/**
 * What the invoice export needs to know about the invoicing tools before
 * offering to send: which ones have a token stored, whether the keychain would
 * even say, and what the chosen tool's account asks of an invoice's tax.
 * `check()` answers the first two; `checked` turns true once it has.
 */
export function useInvoiceReadiness() {
  /** The tools with a token on this computer. */
  const tokens = ref(new Set<ProviderId>())
  const checked = ref(false)
  /** Set when the credential store itself refused to answer. */
  const keyErrorKey = ref<string | null>(null)
  /** What the chosen tool's account asks of an invoice's tax; null when unknown. */
  const accountTax = ref<TaxRequirement | null>(null)

  async function check(): Promise<void> {
    try {
      const found = new Set<ProviderId>()
      for (const provider of offeredProviders()) {
        if ((await getSecret(provider.account)) !== null) found.add(provider.id)
      }
      tokens.value = found
    } catch (err) {
      // `getSecret` throws when there is no OS credential store, and also when
      // the keychain is locked or the prompt was denied. Without this catch the
      // page keeps a permanently empty body and logs an unhandled rejection.
      keyErrorKey.value =
        err instanceof SecretUnavailableError
          ? 'invoice.keyStoreUnavailable'
          : 'invoice.errors.unknown'
    } finally {
      // Whatever happened, the page has to say something.
      checked.value = true
    }
  }

  /**
   * Asked before the send is offered: a small business's Lexware account
   * refuses a taxed invoice, and saying so up front beats a refusal afterwards.
   * Tools that cannot tell leave it unknown.
   */
  async function checkTax(provider: InvoiceProvider): Promise<void> {
    accountTax.value = null
    if (!tokens.value.has(provider.id) || !provider.taxRequirement) return
    accountTax.value = await provider.taxRequirement()
  }

  return { tokens, checked, keyErrorKey, accountTax, check, checkTax }
}
