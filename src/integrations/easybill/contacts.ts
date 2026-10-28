import { z } from 'zod'
import { providerRequest, type ApiDeps } from '@/integrations/invoicing/http'
import type { ContactMatch } from '@/integrations/invoicing/types'
import { EASYBILL_API } from './api'

const customersSchema = z.object({
  items: z.array(
    z.object({
      id: z.coerce.string(),
      display_name: z.string().nullish(),
      company_name: z.string().nullish(),
      first_name: z.string().nullish(),
      last_name: z.string().nullish(),
      number: z.coerce.string().nullish(),
    }),
  ),
})

type Customer = z.infer<typeof customersSchema>['items'][number]

const LIST_LIFETIME_MS = 60_000

const labelOf = (c: Customer): string =>
  c.display_name || c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ')

/**
 * easybill has no free-text customer search, and its limit is ten requests a
 * minute: the customers are read once (up to 1000), and every search after
 * that filters them here.
 */
export class EasybillContacts {
  private all: Promise<Customer[]> | null = null
  private readAt = 0

  constructor(
    private readonly deps: ApiDeps = {},
    private readonly now: () => number = () => Date.now(),
  ) {}

  async search(term: string): Promise<ContactMatch[]> {
    // A minute covers one search dialog's searches; after that the list is
    // read again, so a customer made since, or another account's token, shows.
    if (this.now() - this.readAt > LIST_LIFETIME_MS) this.all = null
    if (!this.all) this.readAt = this.now()
    this.all ??= providerRequest(
      EASYBILL_API,
      '/customers?limit=1000',
      { method: 'GET' },
      this.deps,
    )
      .then((body) => customersSchema.parse(body).items)
      .catch((err: unknown) => {
        this.all = null // a failed read is tried again on the next search
        throw err
      })
    const needle = term.trim().toLowerCase()
    return (await this.all)
      .filter((c) =>
        [labelOf(c), c.company_name, c.number].some((v) => v?.toLowerCase().includes(needle)),
      )
      .map((c) => ({ id: c.id, label: labelOf(c), customerNumber: c.number ?? null }))
  }
}
