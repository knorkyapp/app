import { lexwareRequest, type LexwareDeps } from './client'
import { contactPageSchema, type LexwareContact } from './types'

/** The API rejects a shorter filter outright, so there is nothing to ask. */
const MIN_TERM_LENGTH = 3

type ContactRow = ReturnType<typeof contactPageSchema.parse>['content'][number]

function toContact(row: ContactRow): LexwareContact {
  const person = [row.person?.firstName, row.person?.lastName].filter(Boolean).join(' ').trim()
  // A company name wins: a business contact may also carry a contact person,
  // and the invoice is addressed to the company.
  const label = row.company?.name?.trim() || person || row.id
  const number = row.roles?.customer?.number
  return { id: row.id, label, customerNumber: number === undefined ? null : String(number) }
}

/** Customers matching `term`. Empty — without a request — for a term the API
 *  would refuse. */
export async function searchContacts(
  term: string,
  deps: LexwareDeps = {},
): Promise<LexwareContact[]> {
  const trimmed = term.trim()
  if (trimmed.length < MIN_TERM_LENGTH) return []
  const query = new URLSearchParams({
    customer: 'true',
    name: trimmed,
    page: '0',
    size: '25',
  })
  const body = await lexwareRequest(`/v1/contacts?${query}`, { method: 'GET' }, deps)
  return contactPageSchema.parse(body).content.map(toContact)
}
