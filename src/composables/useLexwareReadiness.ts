import { ref } from 'vue'
import { LEXWARE_ACCOUNT } from '@/integrations/lexware/client'
import { fetchTaxRequirement, type TaxRequirement } from '@/integrations/lexware/profile'
import { getSecret, SecretUnavailableError } from '@/integrations/secrets'

/**
 * What the invoice export needs to know about Lexware before offering to
 * send: whether a key is stored, whether the keychain would even say, and
 * what the Lexware account asks of an invoice's tax. `check()` answers all
 * three; `checked` turns true once it has, whatever the answer.
 */
export function useLexwareReadiness() {
  const hasKey = ref(false)
  const checked = ref(false)
  /** Set when the credential store itself refused to answer. */
  const keyErrorKey = ref<string | null>(null)
  /** What the Lexware account asks of an invoice's tax; null when unknown. */
  const accountTax = ref<TaxRequirement | null>(null)

  async function check(): Promise<void> {
    try {
      hasKey.value = (await getSecret(LEXWARE_ACCOUNT)) !== null
      // Asked before the send is offered: a small business's account refuses
      // a taxed invoice, and saying so up front beats a refusal afterwards.
      if (hasKey.value) accountTax.value = await fetchTaxRequirement()
    } catch (err) {
      // `getSecret` throws when there is no OS credential store, and also when
      // the keychain is locked or the prompt was denied. Without this catch the
      // modal keeps a permanently empty body and logs an unhandled rejection.
      keyErrorKey.value =
        err instanceof SecretUnavailableError
          ? 'invoice.keyStoreUnavailable'
          : 'invoice.errors.unknown'
    } finally {
      // Whatever happened, the modal has to say something.
      checked.value = true
    }
  }

  return { hasKey, checked, keyErrorKey, accountTax, check }
}
