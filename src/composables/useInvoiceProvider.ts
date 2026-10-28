import { computed, watch } from 'vue'
import type { Client } from '@/domain/types'
import {
  availableProviders,
  offeredProviders,
  providerFor,
} from '@/integrations/invoicing/registry'
import type { ProviderId } from '@/integrations/invoicing/types'
import { useInvoiceReadiness } from '@/composables/useInvoiceReadiness'

/**
 * Which invoicing tool a client's invoice goes to, and what is known about
 * the tools: their tokens, and the chosen one's tax rules.
 */
export function useInvoiceProvider(input: {
  client: () => Client
  /** The tool the user picked, when more than one can take the invoice. */
  chosen: () => ProviderId | null
}) {
  const readiness = useInvoiceReadiness()
  const { tokens, checkTax } = readiness

  /** The tools that can take this invoice: a token here, a contact for the client. */
  const available = computed(() => availableProviders(input.client(), tokens.value))
  /**
   * The tool the invoice goes to: the one picked, else the first that can take
   * it. When none can: a tool with a token, so the notice says to link the
   * client there; with no token at all, Lexware Office, and "connect one".
   */
  const provider = computed(
    () =>
      available.value.find((p) => p.id === input.chosen()) ??
      available.value[0] ??
      offeredProviders().find((p) => tokens.value.has(p.id)) ??
      providerFor('lexware'),
  )
  const hasKey = computed(() => tokens.value.has(provider.value.id))
  watch(provider, (p) => void checkTax(p))

  /** Reads the tokens, then the chosen tool's tax rules. */
  async function check(): Promise<void> {
    await readiness.check()
    await checkTax(provider.value)
  }

  return {
    tokens,
    checked: readiness.checked,
    keyErrorKey: readiness.keyErrorKey,
    accountTax: readiness.accountTax,
    available,
    provider,
    hasKey,
    check,
  }
}
