import { z } from 'zod'
import { providerRequest, type ApiDeps } from '@/integrations/invoicing/http'
import { InvoiceApiError, type InvoiceDraft } from '@/integrations/invoicing/types'
import { SEVDESK_API } from './api'

/** sevDesk-Update 2.0 tax rules for revenue (see the API's "Tax Rules"). */
const TAX_RULE = { taxable: '1', smallBusiness: '11' } as const

const listSchema = z.object({
  objects: z.array(z.object({ id: z.coerce.string(), name: z.string().nullish() })),
})

/** The account's first user: sevDesk requires one as the invoice's contact person. */
async function contactPersonId(deps: ApiDeps): Promise<string> {
  const users = listSchema.parse(
    await providerRequest(SEVDESK_API, '/SevUser', { method: 'GET' }, deps),
  )
  const first = users.objects[0]
  if (!first) throw new InvoiceApiError('badRequest', 'sevDesk has no user to name on the invoice')
  return first.id
}

/** The account's hour unit; without one, the piece unit every account has (id 1). */
async function hourUnitId(deps: ApiDeps): Promise<string> {
  const units = listSchema.parse(
    await providerRequest(SEVDESK_API, '/Unity', { method: 'GET' }, deps),
  )
  return units.objects.find((u) => /^(std|stunde|hour)/i.test(u.name ?? ''))?.id ?? '1'
}

/** "YYYY-MM-DD" as seconds since 1970 at local midnight. */
function localMidnightSeconds(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).getTime() / 1000
}

/** "YYYY-MM-DD" as sevDesk's "dd.mm.yyyy". */
const germanDate = (day: string): string => day.split('-').reverse().join('.')

const savedSchema = z.object({
  objects: z.object({ invoice: z.object({ id: z.coerce.string() }) }),
})

/** The draft as sevDesk's invoice factory takes it. */
export function toSevdeskInvoice(draft: InvoiceDraft, personId: string, unitId: string) {
  const gross = draft.taxType === 'gross'
  return {
    invoice: {
      objectName: 'Invoice',
      mapAll: true,
      contact: { id: draft.contactId, objectName: 'Contact' },
      contactPerson: { id: personId, objectName: 'SevUser' },
      invoiceDate: germanDate(draft.invoiceDate),
      deliveryDate: germanDate(draft.serviceStart),
      // a Unix timestamp, unlike deliveryDate: the schema types it as an integer
      deliveryDateUntil: localMidnightSeconds(draft.serviceEnd),
      header: draft.title,
      headText: draft.introduction,
      status: '100',
      invoiceType: 'RE',
      currency: draft.currency,
      discount: 0,
      showNet: !gross,
      taxRule: {
        id: draft.taxType === 'vatfree' ? TAX_RULE.smallBusiness : TAX_RULE.taxable,
        objectName: 'TaxRule',
      },
      // required by the schema; the tax rule above is what sevDesk applies
      taxRate: 0,
      taxText: '',
      taxType: 'default',
      addressCountry: { id: 1, objectName: 'StaticCountry' },
    },
    invoicePosSave: draft.lines.map((line) => {
      const pos: Record<string, unknown> = {
        objectName: 'InvoicePos',
        mapAll: true,
        quantity: line.hours,
        [gross ? 'priceGross' : 'price']: line.unitPriceCents / 100,
        name: line.name,
        unity: { id: unitId, objectName: 'Unity' },
        taxRate: draft.taxRatePercentage,
      }
      if (line.description) pos.text = line.description
      return pos
    }),
  }
}

/**
 * A draft (status 100) through the invoice factory. Never sent or booked:
 * the user reviews it in sevDesk.
 */
export async function createSevdeskDraft(
  draft: InvoiceDraft,
  deps: ApiDeps = {},
): Promise<{ id: string }> {
  const [personId, unitId] = [await contactPersonId(deps), await hourUnitId(deps)]
  const body = toSevdeskInvoice(draft, personId, unitId)
  const answer = await providerRequest(
    SEVDESK_API,
    '/Invoice/Factory/saveInvoice',
    { method: 'POST', body },
    deps,
  )
  const parsed = savedSchema.safeParse(answer)
  if (!parsed.success) {
    // sevDesk answered 2xx: the draft exists. Reporting a failure would invite
    // a second send.
    throw new InvoiceApiError(
      'createdUnverifiable',
      'sevDesk created the invoice but the answer could not be read',
    )
  }
  return { id: parsed.data.objects.invoice.id }
}

/**
 * Whether sevDesk still has the invoice. sevDesk answers a missing invoice with
 * 400 ("Invoice was not found") as well as 404; anything else that fails is
 * `unknown`, never `deleted`.
 */
export async function sevdeskInvoiceStatus(
  id: string,
  deps: ApiDeps = {},
): Promise<'exists' | 'deleted' | 'unknown'> {
  try {
    await providerRequest(
      SEVDESK_API,
      `/Invoice/${encodeURIComponent(id)}`,
      { method: 'GET' },
      deps,
    )
    return 'exists'
  } catch (err) {
    if (err instanceof InvoiceApiError && (err.kind === 'notFound' || err.status === 400)) {
      return 'deleted'
    }
    return 'unknown'
  }
}
