import { z } from 'zod'
import { providerRequest, type ApiDeps } from '@/integrations/invoicing/http'
import type { ContactMatch } from '@/integrations/invoicing/types'
import { SEVDESK_API } from './api'

const contactsSchema = z.object({
  objects: z.array(
    z.object({
      id: z.coerce.string(),
      name: z.string().nullish(),
      surename: z.string().nullish(),
      familyname: z.string().nullish(),
      customerNumber: z.coerce.string().nullish(),
    }),
  ),
})

/** Organizations and persons whose name matches `term`. */
export async function searchSevdeskContacts(
  term: string,
  deps: ApiDeps = {},
): Promise<ContactMatch[]> {
  const query = `depth=1&name=${encodeURIComponent(term)}&limit=25`
  const body = contactsSchema.parse(
    await providerRequest(SEVDESK_API, `/Contact?${query}`, { method: 'GET' }, deps),
  )
  return body.objects.map((c) => ({
    id: c.id,
    label: c.name || [c.surename, c.familyname].filter(Boolean).join(' '),
    customerNumber: c.customerNumber ?? null,
  }))
}
