import type { InvoiceProvider } from '@/integrations/invoicing/types'
import { SEVDESK_ACCOUNT } from './api'
import { searchSevdeskContacts } from './contacts'
import { createSevdeskDraft, sevdeskInvoiceStatus } from './invoices'
import { verifySevdeskToken } from './token'

export { createSevdeskDraft, searchSevdeskContacts, sevdeskInvoiceStatus, verifySevdeskToken }

const SEVDESK_APP = 'https://my.sevdesk.de/'

export const sevdeskProvider: InvoiceProvider = {
  id: 'sevdesk',
  name: 'sevDesk',
  account: SEVDESK_ACCOUNT,
  tokenUrl: 'https://my.sevdesk.de/admin/userManagement',
  contactField: 'sevdeskContactId',
  currencies: 'any',
  verifyToken: verifySevdeskToken,
  searchContacts: (term) => searchSevdeskContacts(term),
  createDraft: (draft) => createSevdeskDraft(draft),
  status: (id) => sevdeskInvoiceStatus(id),
  // the start page until a document address is confirmed with a real account
  invoiceUrl: () => SEVDESK_APP,
}
