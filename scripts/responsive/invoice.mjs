// The invoice page, which only the desktop app offers: it needs a Lexware key
// from the OS credential store. The audit shows it in the browser anyway, in
// a context of its own, by rewriting two of the dev server's modules there:
// the page believes it runs on the desktop, and the key check finds a key.
// Every request off this computer is blocked first, so nothing reaches
// Lexware. Then each state sets the invoice form's own state (inPage.mjs
// setState), as states.mjs does for the rest of the app.

import { readFileSync } from 'node:fs'

/** Where a device switches on features behind a switch (src/config/features.ts). */
const { slug } = JSON.parse(
  readFileSync(new URL('../../src/config/app-identity.json', import.meta.url), 'utf8'),
)
const FEATURES_KEY = `${slug}.features`

/** Module rewrites: `from` must still be in the served module, or the audit says so. */
const REWRITES = [
  {
    path: '/src/pages/invoice/[client]/[month].vue',
    from: 'const canInvoice = isTauri()',
    to: 'const canInvoice = true',
  },
  {
    path: '/src/composables/useInvoiceReadiness.ts',
    // as the dev server serves it: compiled, without the source's brackets
    from: 'if (await getSecret(provider.account) !== null) found.add(provider.id);',
    // a token for every tool
    to: 'found.add(provider.id);',
  },
]

/**
 * Installs the rewrites in `context`. Returns the rewrites that found nothing
 * to rewrite, filled in as the modules load.
 */
export async function fakeDesktopInvoicing(context) {
  const missed = new Set(REWRITES.map((r) => r.path))
  // the tools behind the feature switch too, so the choice between them is seen
  await context.addInitScript((key) => localStorage.setItem(key, 'invoiceTools'), FEATURES_KEY)
  await context.route(
    (url) => !['localhost', '127.0.0.1'].includes(url.hostname),
    (r) => r.abort(),
  )
  await context.route(
    (url) =>
      REWRITES.some((r) => decodeURIComponent(url.pathname) === r.path) &&
      !url.searchParams.has('type'), // a .vue file's style block comes separately
    async (route) => {
      const url = new URL(route.request().url())
      const rewrite = REWRITES.find((r) => decodeURIComponent(url.pathname) === r.path)
      const response = await route.fetch()
      const body = await response.text()
      if (body.includes(rewrite.from)) missed.delete(rewrite.path)
      await route.fulfill({ response, body: body.replace(rewrite.from, rewrite.to) })
    },
  )
  return missed
}

/** Gives the first client a Lexware Office and an easybill customer, so the
 *  form is not blocked on it and shows the choice between the two tools. */
export function fakeLexwareContact(clientId) {
  const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
  const client = stores.get('clients').lookup.get(clientId)
  if (!client) return `no client ${clientId}`
  client.lexwareContactId = 'audit-contact'
  client.easybillCustomerId = 'audit-customer'
  return 'ok'
}

const FORM = 'InvoiceExport.vue'
const PREVIOUS = {
  target: FORM,
  key: 'previous',
  value: { externalId: 'audit-invoice', createdAt: '2026-09-30T10:00:00.000Z' },
}
const SEND_ERROR = {
  target: FORM,
  key: 'sendError',
  value: {
    kind: 'badRequest',
    message: 'Lexware refused the invoice.',
    explained: ['The contact has no address.'],
    unexplained: ['voucherItems[0].unitPrice.netAmount: must not be negative'],
  },
}

/** `route` is filled in by the audit: the first client's invoice for this month. */
export const INVOICE_STATES = [
  { name: 'invoice: ready to send', set: [], reset: [] },
  {
    name: 'invoice: already sent once',
    set: [PREVIOUS],
    reset: [{ ...PREVIOUS, value: null }],
  },
  {
    name: 'invoice: send failed',
    set: [SEND_ERROR],
    reset: [{ ...SEND_ERROR, value: null }],
  },
  {
    // the progress dialog, while the draft is on its way
    name: 'invoice: sending',
    set: [
      { target: FORM, key: 'phase', value: 'creating' },
      { target: FORM, key: 'busy', value: true },
    ],
    reset: [
      { target: FORM, key: 'busy', value: false },
      { target: FORM, key: 'phase', value: null },
    ],
  },
  {
    name: 'invoice: sent',
    set: [{ target: FORM, key: 'sentInvoiceId', value: 'audit-invoice' }],
    reset: [{ target: FORM, key: 'sentInvoiceId', value: null }],
  },
]
