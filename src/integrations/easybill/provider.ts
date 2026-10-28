import type { InvoiceProvider } from '@/integrations/invoicing/types'
import { EASYBILL_ACCOUNT } from './api'
import { EasybillContacts } from './contacts'
import { createEasybillDraft, easybillInvoiceStatus } from './invoices'
import { verifyEasybillToken } from './token'

export { createEasybillDraft, EasybillContacts, easybillInvoiceStatus, verifyEasybillToken }

const EASYBILL_APP = 'https://www.easybill.de/'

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
