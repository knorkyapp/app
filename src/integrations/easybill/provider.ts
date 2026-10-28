import { z } from 'zod'
import { type Transport, tauriTransport } from '@/integrations/transport'
import type { TokenCheck } from '@/integrations/issues/types'
import { providerRequest, type ApiDeps } from '@/integrations/invoicing/http'
import {
  InvoiceApiError,
  type ContactMatch,
  type InvoiceDraft,
  type InvoiceProvider,
} from '@/integrations/invoicing/types'
import { EASYBILL_ACCOUNT, EASYBILL_API } from './api'

const EASYBILL_APP = 'https://www.easybill.de/'

/** Check a candidate token with the smallest request there is. */
export async function verifyEasybillToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(`${EASYBILL_API.base}/customers?limit=1`, {
      method: 'GET',
      headers: { Authorization: EASYBILL_API.authHeader(token), Accept: 'application/json' },
    })
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'rejected' }
    if (!response.ok) return { ok: false, reason: 'unexpected' }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}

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

const createdSchema = z.object({ id: z.coerce.string() })

/**
 * A draft document: easybill keeps it a draft until `/documents/{id}/done`,
 * which this app never calls. Prices are in cents.
 */
export async function createEasybillDraft(
  draft: InvoiceDraft,
  deps: ApiDeps = {},
): Promise<{ id: string }> {
  const gross = draft.taxType === 'gross'
  const body = {
    type: 'INVOICE',
    customer_id: Number(draft.contactId),
    title: draft.title,
    text_prefix: draft.introduction,
    document_date: draft.invoiceDate,
    currency: draft.currency,
    calc_vat_from: gross ? 1 : 0,
    vat_option: draft.taxType === 'vatfree' ? 'smallBusiness' : null,
    // the time of supply a German invoice must state: the month the hours
    // were tracked in (without it easybill prints "the invoice date")
    service_date: { type: 'SERVICE', date_from: draft.serviceStart, date_to: draft.serviceEnd },
    items: draft.lines.map((line) => {
      // an issue id goes in the article number, the task describes it
      const item: Record<string, unknown> = { type: 'POSITION' }
      if (line.description) item.number = line.name
      item.description = line.description ?? line.name
      item.quantity = line.hours
      item.unit = draft.unitName
      item[gross ? 'single_price_gross' : 'single_price_net'] = line.unitPriceCents
      item.vat_percent = draft.taxRatePercentage
      return item
    }),
  }
  const answer = await providerRequest(EASYBILL_API, '/documents', { method: 'POST', body }, deps)
  const parsed = createdSchema.safeParse(answer)
  if (!parsed.success) {
    // easybill answered 2xx: the draft exists. Reporting a failure would
    // invite a second send.
    throw new InvoiceApiError(
      'createdUnverifiable',
      'easybill created the invoice but the answer could not be read',
    )
  }
  return { id: parsed.data.id }
}

/** `deleted` only on easybill's own "not found"; anything else is `unknown`. */
export async function easybillInvoiceStatus(
  id: string,
  deps: ApiDeps = {},
): Promise<'exists' | 'deleted' | 'unknown'> {
  try {
    await providerRequest(
      EASYBILL_API,
      `/documents/${encodeURIComponent(id)}`,
      { method: 'GET' },
      deps,
    )
    return 'exists'
  } catch (err) {
    return err instanceof InvoiceApiError && err.kind === 'notFound' ? 'deleted' : 'unknown'
  }
}

/** One customer list, read at most once a minute: easybill's limit makes re-reading costly. */
const contacts = new EasybillContacts()

export const easybillProvider: InvoiceProvider = {
  id: 'easybill',
  name: 'easybill',
  account: EASYBILL_ACCOUNT,
  tokenUrl: 'https://www.easybill.de/app/settings/api',
  contactField: 'easybillCustomerId',
  currencies: 'any',
  verifyToken: verifyEasybillToken,
  searchContacts: (term) => contacts.search(term),
  createDraft: (draft) => createEasybillDraft(draft),
  status: (id) => easybillInvoiceStatus(id),
  // the start page until a document address is confirmed with a real account
  invoiceUrl: () => EASYBILL_APP,
}
