import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import InvoiceExport from './InvoiceExport.vue'
import { dayIso, todayKey } from '@/utils/report/toInvoiceDraft'
import { InvoiceApiError } from '@/integrations/invoicing/types'
import { SecretUnavailableError } from '@/integrations/secrets'
import type { Client } from '@/domain/types'
import { SLOW_SEND_MS } from '@/composables/useInvoiceSend'
import { cleanUpAfterEach, pressEscape } from '@/components/ui/dialogTesting'
import type { ClientReport } from '@/utils/monthReport'

const getSecret = vi.fn()
vi.mock('@/integrations/secrets', () => ({
  getSecret: (...a: unknown[]) => getSecret(...a),
  SecretUnavailableError: class extends Error {},
}))

const createDraftInvoice = vi.fn()
const invoiceStatus = vi.fn()
vi.mock('@/integrations/lexware/invoices', () => ({
  createDraftInvoice: (...a: unknown[]) => createDraftInvoice(...a),
  invoiceStatus: (...a: unknown[]) => invoiceStatus(...a),
  invoiceUrl: (id: string) => `https://app.lexware.de/permalink/invoices/view/${id}`,
}))

// What the Lexware account asks of an invoice's tax; null: nothing known.
const fetchTaxRequirement = vi.fn()
vi.mock('@/integrations/lexware/profile', async (actual) => ({
  ...(await actual<object>()),
  fetchTaxRequirement: () => fetchTaxRequirement(),
}))

// easybill, the second tool these tests offer: its sends and lookups, faked
const easybillCreate = vi.fn()
const easybillStatus = vi.fn()
vi.mock('@/integrations/easybill/provider', async (actual) => {
  const real = await actual<typeof import('@/integrations/easybill/provider')>()
  return {
    ...real,
    easybillProvider: {
      ...real.easybillProvider,
      createDraft: (...a: unknown[]) => easybillCreate(...a),
      status: (...a: unknown[]) => easybillStatus(...a),
    },
  }
})

const openExternal = vi.fn()
vi.mock('@/utils/openExternal', () => ({ openExternal: (...a: unknown[]) => openExternal(...a) }))

const record = vi.fn()
const latestFor = vi.fn()
// `load()` parks its failure in `error` rather than throwing, so the fake has
// to be able to do the same — a getter, because the component reads it after
// awaiting `load()`.
const loadError = { value: null as string | null }
vi.mock('@/stores/invoiceExports', () => ({
  useInvoiceExportsStore: () => ({
    load: vi.fn(),
    record,
    latestFor,
    // newest first, from the same fake the older tests already set
    allFor: (clientId: string, month: string) => {
      const found = latestFor(clientId, month)
      return found ? [found] : []
    },
    get error() {
      return loadError.value
    },
  }),
}))

const client = (over: Partial<Client> = {}): Client =>
  ({
    id: 'c1',
    workspaceId: 'w1',
    name: 'Acme',
    color: '#3257e8',
    icon: '',
    hourlyRateCents: 9500,
    currency: 'EUR',
    lexwareContactId: 'lex-1',
    taxType: 'net',
    taxRatePercentage: 19,
    goals: [],
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    ...over,
  }) as Client

const report = (over: Partial<ClientReport> = {}): ClientReport => ({
  clientId: 'c1',
  clientName: 'Acme',
  clientColor: '#3257e8',
  ms: 7_200_000,
  earnedCents: 19000,
  currency: 'EUR',
  tasks: [
    {
      taskId: 't1',
      title: 'Build the thing',
      projectName: 'P',
      identifier: 'ENG-42',
      ms: 7_200_000,
      earnedCents: 19000,
      rateCents: 9500,
      firstStart: '2026-09-03T09:00:00.000Z',
    },
  ],
  ...over,
})

// No $t stub: vitest.setup.ts installs the real i18n on every mount. Assertions
// therefore go through `data-reason`, not translated copy — a test that pins
// English wording breaks the moment the wording improves.
/** A record of an invoice sent for this client-month before. */
const sentBefore = {
  id: 'e1',
  clientId: 'c1',
  month: '2026-09',
  provider: 'lexware',
  externalId: 'inv-old',
  totalCents: 19000,
  currency: 'EUR',
  createdAt: '2026-09-30T10:00:00.000Z',
}

const mountExport = (props: Record<string, unknown> = {}) =>
  mount(InvoiceExport, {
    props: { report: report(), client: client(), monthKey: '2026-09', ...props },
    global: { stubs: { RouterLink: true } },
    // the send's progress dialog finds its title by id in the page
    attachTo: document.body,
  })

describe('InvoiceExport', () => {
  cleanUpAfterEach()
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    getSecret.mockResolvedValue('key-1')
    fetchTaxRequirement.mockResolvedValue(null)
    invoiceStatus.mockResolvedValue('exists')
    latestFor.mockReturnValue(null)
    loadError.value = null
  })

  it('previews one line per task with its hours and rate', async () => {
    const wrapper = mountExport()
    await flushPromises()
    const rows = wrapper.findAll('[data-test="invoice-line"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('Build the thing')
    expect(rows[0].text()).toContain('ENG-42')
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeUndefined()
  })

  it('shows neither the blocked notice nor the preview before the key check resolves', () => {
    // No `await flushPromises()`: this asserts the state exactly as it is
    // right after mount, while `onMounted`'s `exports.load()` / `getSecret()`
    // chain is still pending. Treating this window as "not blocked" would let
    // the preview compute a draft from a client that has not cleared any of
    // the checks yet.
    const wrapper = mountExport()
    expect(wrapper.find('[data-test="invoice-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
  })

  it('blocks when no API key is stored, and points at settings', async () => {
    getSecret.mockResolvedValue(null)
    const wrapper = mountExport()
    await flushPromises()
    const blocked = wrapper.find('[data-test="invoice-blocked"]')
    expect(blocked.attributes('data-reason')).toBe('noKey')
    expect(wrapper.find('[data-test="invoice-fix-key"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
  })

  it('blocks when the client has no Lexware contact, and points at the client', async () => {
    const wrapper = mountExport({ client: client({ lexwareContactId: null }) })
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe(
      'noContact',
    )
    expect(wrapper.find('[data-test="invoice-fix-contact"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
  })

  it('blocks a non-EUR report before the API can refuse it', async () => {
    const wrapper = mountExport({ report: report({ currency: 'USD' }) })
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('currency')
    expect(createDraftInvoice).not.toHaveBeenCalled()
  })

  it('blocks a month with nothing tracked', async () => {
    const wrapper = mountExport({ report: report({ tasks: [], ms: 0, earnedCents: 0 }) })
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('empty')
  })

  it('blocks a month whose only time rounds to no line at all', async () => {
    const tiny = report().tasks.map((t) => ({ ...t, ms: 10_000, earnedCents: 0 }))
    const wrapper = mountExport({ report: report({ tasks: tiny, ms: 10_000, earnedCents: 0 }) })
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('empty')
    expect(createDraftInvoice).not.toHaveBeenCalled()
  })

  it('blocks a month whose time has no rate anywhere: an invoice of 0.00', async () => {
    const free = report().tasks.map((t) => ({ ...t, rateCents: 0, earnedCents: 0 }))
    const wrapper = mountExport({ report: report({ tasks: free, earnedCents: 0 }) })
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('noRate')
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
    expect(createDraftInvoice).not.toHaveBeenCalled()
  })

  it('warns when this client-month was already invoiced and needs a confirmation', async () => {
    latestFor.mockReturnValue({
      id: 'e1',
      clientId: 'c1',
      month: '2026-09',
      provider: 'lexware',
      externalId: 'inv-old',
      totalCents: 19000,
      currency: 'EUR',
      createdAt: '2026-09-30T10:00:00.000Z',
    })
    const wrapper = mountExport()
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-test="invoice-confirm-again"]').setValue(true)
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeUndefined()
  })

  it('dates the invoice today unless another day is picked', async () => {
    createDraftInvoice.mockResolvedValue({ id: 'inv-1', resourceUri: 'x' })
    record.mockResolvedValue({ externalId: 'inv-1' })
    const wrapper = mountExport()
    await flushPromises()

    const field = wrapper.find<HTMLInputElement>('[data-test="invoice-date"]')
    expect(field.element.value).toBe(todayKey())

    await field.setValue('2026-10-01')
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(createDraftInvoice.mock.calls[0][0].voucherDate).toBe(dayIso('2026-10-01'))
  })

  it('does not send without a date', async () => {
    const wrapper = mountExport()
    await flushPromises()

    await wrapper.find('[data-test="invoice-date"]').setValue('')

    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeDefined()
  })

  /** What the user did: deleted the draft in Lexware; the record stays here. */
  it('counts a month as not invoiced once Lexware no longer has the invoice', async () => {
    latestFor.mockReturnValue(sentBefore)
    invoiceStatus.mockResolvedValue('deleted')
    const wrapper = mountExport()
    await flushPromises()

    expect(invoiceStatus).toHaveBeenCalledWith('inv-old')
    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-previous-deleted"]').text()).toContain('2026-09-30')
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps the warning when Lexware cannot say whether the invoice is still there', async () => {
    latestFor.mockReturnValue(sentBefore)
    invoiceStatus.mockResolvedValue('unknown')
    const wrapper = mountExport()
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeDefined()
  })

  it('offers no send before the earlier invoice has been looked up', async () => {
    latestFor.mockReturnValue(sentBefore)
    let answer: (status: string) => void = () => {}
    invoiceStatus.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = mountExport()
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
    answer('exists')
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(true)
  })

  it('sends the draft, records it once, and offers the permalink', async () => {
    createDraftInvoice.mockResolvedValue({ id: 'inv-1', resourceUri: 'x' })
    record.mockResolvedValue({ externalId: 'inv-1' })
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(createDraftInvoice).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0][0]).toMatchObject({
      clientId: 'c1',
      month: '2026-09',
      provider: 'lexware',
      externalId: 'inv-1',
      currency: 'EUR',
    })
    await wrapper.find('[data-test="invoice-open"]').trigger('click')
    expect(openExternal).toHaveBeenCalledWith(
      'https://app.lexware.de/permalink/invoices/view/inv-1',
    )
  })

  it('stays open and genuinely retryable after a failure, recording nothing', async () => {
    createDraftInvoice.mockRejectedValueOnce(new InvoiceApiError('notFound', 'gone', 404))
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-error"]').attributes('data-kind')).toBe('notFound')
    expect(record).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeUndefined()

    // A button that merely `exists()` could still be permanently disabled if
    // `busy` were never reset — assert it is actually pressable, then press
    // it again for real, with the call now succeeding.
    const sendButton = wrapper.find('[data-test="invoice-send"]')
    expect(sendButton.exists()).toBe(true)
    expect(sendButton.attributes('disabled')).toBeUndefined()

    createDraftInvoice.mockResolvedValueOnce({ id: 'inv-2', resourceUri: 'x' })
    record.mockResolvedValueOnce({ externalId: 'inv-2' })
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(createDraftInvoice).toHaveBeenCalledTimes(2)
    expect(record).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="invoice-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-error"]').exists()).toBe(false)
  })

  /** The refusal the user hit, said in their language with the way out. */
  it('explains a refusal it understands, and quotes one it does not', async () => {
    createDraftInvoice.mockRejectedValueOnce(
      new InvoiceApiError('notAllowed', 'Lexware returned 406', 406, [
        "Tax type 'net' not allowed for this organization",
        'lineItems[0].name: too long',
      ]),
    )
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    const error = wrapper.find('[data-test="invoice-error"]')
    expect(error.text()).toContain('does not allow the tax type “Net plus VAT”')
    expect(error.text()).not.toContain('not allowed for this organization')
    expect(wrapper.find('[data-test="invoice-error-issues"]').text()).toContain(
      'lineItems[0].name: too long',
    )

    createDraftInvoice.mockRejectedValueOnce(new InvoiceApiError('server', 'down', 503))
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-error"]').attributes('data-kind')).toBe('server')
    expect(wrapper.find('[data-test="invoice-error-issues"]').exists()).toBe(false)
  })

  it('says before sending that a small business can only invoice VAT-free', async () => {
    fetchTaxRequirement.mockResolvedValue({ taxType: 'vatfree', reason: 'smallBusiness' })
    const wrapper = mountExport()
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('taxType')
    expect(wrapper.find('[data-test="invoice-fix-contact"]').attributes('to')).toContain(
      '/client/c1/edit',
    )
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
  })

  it('lets a VAT-free client of a small business send', async () => {
    fetchTaxRequirement.mockResolvedValue({ taxType: 'vatfree', reason: 'smallBusiness' })
    const wrapper = mountExport({ client: client({ taxType: 'vatfree' }) })
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeUndefined()
  })

  it('treats a created invoice with a failed local record as sent, not failed', async () => {
    // `exports.record` rethrows by design. If the draft was already accepted
    // by Lexware and only the local bookkeeping failed, that must not be
    // reported as an ordinary send failure — the draft is real, sending again
    // would duplicate it, and the "already invoiced" guard silently won't
    // catch it later since nothing was recorded. The screen must say so.
    createDraftInvoice.mockResolvedValue({ id: 'inv-1', resourceUri: 'x' })
    record.mockRejectedValue(new Error('disk full'))
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-record-failed"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-sent"]').exists()).toBe(false)
  })

  it('hides the already-invoiced banner once the new send has succeeded', async () => {
    latestFor.mockReturnValue({
      id: 'e1',
      clientId: 'c1',
      month: '2026-09',
      provider: 'lexware',
      externalId: 'inv-old',
      totalCents: 19000,
      currency: 'EUR',
      createdAt: '2026-09-30T10:00:00.000Z',
    })
    createDraftInvoice.mockResolvedValue({ id: 'inv-2', resourceUri: 'x' })
    record.mockResolvedValue({ externalId: 'inv-2' })
    const wrapper = mountExport()
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(true)

    await wrapper.find('[data-test="invoice-confirm-again"]').setValue(true)
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-sent"]').exists()).toBe(true)
  })

  it('reports a 2xx it could not read as created, not as a failed send', async () => {
    // A 2xx means the invoice exists. Calling that a failure re-enables the
    // button, and the next press creates a second real invoice that nothing
    // would ever warn about.
    createDraftInvoice.mockRejectedValue(
      new InvoiceApiError('createdUnverifiable', 'unreadable body'),
    )
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-created-unverifiable"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-error"]').exists()).toBe(false)
    // Retired, and with no id there is no permalink to offer either.
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-open"]').exists()).toBe(false)
    expect(record).not.toHaveBeenCalled()
  })

  it('falls back to the generic message when the failure is not a Lexware error', async () => {
    createDraftInvoice.mockRejectedValue(new TypeError('boom'))
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-error"]').attributes('data-kind')).toBe('unknown')
    // Nothing reached Lexware, so this one stays retryable.
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeUndefined()
  })

  it('asks for confirmation when it could not check whether this month was invoiced', async () => {
    // `load()` swallows its failure into `error`. Ignoring that presents a
    // failed read as a clean "never invoiced" month — one click to a duplicate.
    loadError.value = 'database is locked'
    const wrapper = mountExport()
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-history-unknown"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-test="invoice-confirm-again"]').setValue(true)
    expect(wrapper.find('[data-test="invoice-send"]').attributes('disabled')).toBeUndefined()
  })

  it('says so when there is no credential store, instead of showing an empty page', async () => {
    getSecret.mockRejectedValue(new SecretUnavailableError('no credential store'))
    const wrapper = mountExport()
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-key-error"]').attributes('data-kind')).toBe(
      'unavailable',
    )
    // Not "no key is stored": we never got to find out.
    expect(wrapper.find('[data-test="invoice-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(false)
  })

  it('falls back to the generic message when the key read fails some other way', async () => {
    getSecret.mockRejectedValue(new Error('keychain is locked'))
    const wrapper = mountExport()
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-key-error"]').attributes('data-kind')).toBe('unknown')
  })

  it('previews the lines that will actually be sent, and sums to the printed total', async () => {
    // The mapper drops a line whose hours round to 0.00. Showing it anyway
    // prints a row Lexware never sees and a money column that does not add up.
    const wrapper = mountExport({
      report: report({
        ms: 8_898_000,
        earnedCents: 26_089,
        tasks: [
          {
            taskId: 't1',
            title: 'Build the thing',
            projectName: 'P',
            identifier: 'ENG-42',
            ms: 5_555_000,
            earnedCents: 14_659,
            rateCents: 9500,
            firstStart: '2026-09-03T09:00:00.000Z',
          },
          {
            // Rounds to 0.93 h at an odd rate, so the line total only lands on
            // the printed sum if the row is rounded the way the mapper rounds.
            taskId: 't2',
            title: 'Fix the other thing',
            projectName: 'P',
            identifier: null,
            ms: 3_333_000,
            earnedCents: 11_429,
            rateCents: 12_345,
            firstStart: '2026-09-03T09:00:00.000Z',
          },
          {
            taskId: 't3',
            title: 'Ten seconds of nothing',
            projectName: 'P',
            identifier: null,
            ms: 10_000,
            earnedCents: 26,
            rateCents: 9500,
            firstStart: '2026-09-03T09:00:00.000Z',
          },
        ],
      }),
    })
    await flushPromises()

    const rows = wrapper.findAll('[data-test="invoice-line"]')
    expect(rows).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Ten seconds of nothing')

    const summed = rows.reduce(
      (total, row) => total + Number(row.find('td[data-cents]').attributes('data-cents')),
      0,
    )
    expect(summed).toBe(
      Number(wrapper.find('[data-test="invoice-total"]').attributes('data-cents')),
    )
  })

  it('shows the rounding notice only when the two totals disagree', async () => {
    const agreeing = mountExport()
    await flushPromises()
    expect(agreeing.find('[data-test="invoice-rounding"]').exists()).toBe(false)

    const drifting = mountExport({
      report: report({
        earnedCents: 14660,
        ms: 5_555_000,
        tasks: [
          {
            taskId: 't1',
            title: 'Odd',
            projectName: 'P',
            identifier: null,
            ms: 5_555_000,
            earnedCents: 14660,
            rateCents: 9500,
            firstStart: '2026-09-03T09:00:00.000Z',
          },
        ],
      }),
    })
    await flushPromises()
    expect(drifting.find('[data-test="invoice-rounding"]').exists()).toBe(true)
  })
})

describe('InvoiceExport, leaving', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    getSecret.mockResolvedValue('key-1')
    fetchTaxRequirement.mockResolvedValue(null)
    invoiceStatus.mockResolvedValue('exists')
    latestFor.mockReturnValue(null)
    loadError.value = null
  })

  it('asks to leave from Cancel', async () => {
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.get('[data-test="invoice-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('lets a fix-it link navigate by itself, without asking to leave as well', async () => {
    getSecret.mockResolvedValue(null)
    const wrapper = mountExport()
    await flushPromises()
    await wrapper.get('[data-test="invoice-fix-key"]').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

describe('InvoiceExport, choosing the tool', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    for (const f of [
      getSecret,
      createDraftInvoice,
      invoiceStatus,
      record,
      latestFor,
      easybillCreate,
      easybillStatus,
    ]) {
      f.mockReset()
    }
    loadError.value = null
    fetchTaxRequirement.mockResolvedValue(null)
    latestFor.mockReturnValue(null)
    easybillCreate.mockResolvedValue({ id: 'eb-1' })
  })

  const tokensFor = (...accounts: string[]) =>
    getSecret.mockImplementation(async (account: string) =>
      accounts.includes(account) ? 'tok' : null,
    )

  it('offers a choice when two providers can take the invoice', async () => {
    tokensFor('lexware', 'easybill')
    const wrapper = mountExport({ client: client({ easybillCustomerId: '31' }) })
    await flushPromises()

    expect(wrapper.find('[data-test="invoice-provider-lexware"]').exists()).toBe(true)
    await wrapper.find('[data-test="invoice-provider-easybill"]').setValue(true)
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    expect(easybillCreate).toHaveBeenCalledWith(expect.objectContaining({ contactId: '31' }))
    expect(createDraftInvoice).not.toHaveBeenCalled()
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'easybill', externalId: 'eb-1' }),
    )
  })

  it('sends without asking when one provider can', async () => {
    tokensFor('lexware', 'easybill')
    const wrapper = mountExport()
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-provider-lexware"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(true)
  })

  it('explains what is missing when no tool has a token', async () => {
    tokensFor()
    const wrapper = mountExport()
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('noKey')
  })

  it('lets easybill send a USD invoice and keeps Lexware at EUR', async () => {
    tokensFor('easybill')
    const usd = report({ currency: 'USD' })
    const easy = mountExport({
      report: usd,
      client: client({ lexwareContactId: null, easybillCustomerId: '31' }),
    })
    await flushPromises()
    expect(easy.find('[data-test="invoice-blocked"]').exists()).toBe(false)

    tokensFor('lexware')
    const lex = mountExport({ report: usd })
    await flushPromises()
    expect(lex.find('[data-test="invoice-blocked"]').attributes('data-reason')).toBe('currency')
  })

  it('an earlier export for a provider without a token reads as unknown', async () => {
    tokensFor('lexware')
    latestFor.mockReturnValue({ ...sentBefore, provider: 'easybill' })
    const wrapper = mountExport()
    await flushPromises()
    expect(easybillStatus).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="invoice-already"]').exists()).toBe(true)
  })
})

describe('InvoiceExport, a tool connected but not for this client', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    getSecret.mockReset()
    latestFor.mockReturnValue(null)
    loadError.value = null
    fetchTaxRequirement.mockResolvedValue(null)
  })

  it('says to link the client in that tool, not that no tool is connected', async () => {
    getSecret.mockImplementation(async (account: string) => (account === 'sevdesk' ? 'tok' : null))
    const wrapper = mountExport({ client: client({ lexwareContactId: null }) })
    await flushPromises()
    const blocked = wrapper.find('[data-test="invoice-blocked"]')
    expect(blocked.attributes('data-reason')).toBe('noContact')
    expect(blocked.text()).toContain('sevDesk')
  })
})

describe('InvoiceExport, feature switch off', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    getSecret.mockReset()
    latestFor.mockReturnValue(null)
    loadError.value = null
    fetchTaxRequirement.mockResolvedValue(null)
  })

  it('sends to Lexware Office only, with no choice, though easybill could take it', async () => {
    vi.stubEnv('VITE_FEATURES', '')
    getSecret.mockResolvedValue('tok')
    const wrapper = mountExport({ client: client({ easybillCustomerId: '31' }) })
    await flushPromises()
    expect(wrapper.find('[data-test="invoice-provider-easybill"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="invoice-send"]').exists()).toBe(true)
  })
})

describe('InvoiceExport, feature switch off, no key', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    getSecret.mockReset()
    latestFor.mockReturnValue(null)
    loadError.value = null
  })

  it('asks for a Lexware Office key and names no hidden tool', async () => {
    vi.stubEnv('VITE_FEATURES', '')
    getSecret.mockResolvedValue(null)
    const wrapper = mountExport()
    await flushPromises()
    const blocked = wrapper.find('[data-test="invoice-blocked"]')
    expect(blocked.attributes('data-reason')).toBe('noKey')
    expect(blocked.text()).toContain('Lexware')
    expect(blocked.text()).not.toContain('sevDesk')
    expect(blocked.text()).not.toContain('easybill')
  })
})

describe('InvoiceExport, the tool of a send', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    for (const f of [getSecret, record, easybillCreate, createDraftInvoice]) f.mockReset()
    latestFor.mockReturnValue(null)
    loadError.value = null
    fetchTaxRequirement.mockResolvedValue(null)
  })

  it('records the tool it sent to, even when the client changes during the send', async () => {
    getSecret.mockResolvedValue('tok')
    let answer: (v: { id: string }) => void = () => {}
    easybillCreate.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = mountExport({ client: client({ easybillCustomerId: '31' }) })
    await flushPromises()
    await wrapper.find('[data-test="invoice-provider-easybill"]').setValue(true)
    await wrapper.find('[data-test="invoice-send"]').trigger('click')
    await flushPromises()

    // another device unlinks easybill while the send is under way
    await wrapper.setProps({ client: client({ easybillCustomerId: null }) })
    answer({ id: 'eb-7' })
    await flushPromises()

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'easybill', externalId: 'eb-7' }),
    )
  })

  describe('naming the tool and showing the send', () => {
    // the progress dialog sits at the page's end, outside the component
    const progress = () => document.body.querySelector('[data-test="invoice-progress"]')
    const mountOnPage = () => mountExport()
    afterEach(() => vi.useRealTimers())

    it('says before the send that the draft is made in Lexware', async () => {
      const wrapper = mountExport()
      await flushPromises()
      expect(wrapper.find('[data-test="invoice-via"]').text()).toContain('Lexware Office')
      expect(wrapper.find('[data-test="invoice-send"]').text()).toContain('Lexware Office')
    })

    it('shows the steps in a dialog while the invoice is on its way, and closes it after', async () => {
      let created!: (v: { id: string; resourceUri: string }) => void
      createDraftInvoice.mockReturnValue(new Promise((resolve) => (created = resolve)))
      let recorded!: (v: unknown) => void
      record.mockReturnValue(new Promise((resolve) => (recorded = resolve)))
      const wrapper = mountOnPage()
      await flushPromises()
      expect(progress()).toBeNull()

      await wrapper.find('[data-test="invoice-send"]').trigger('click')
      await flushPromises()
      expect(progress()?.getAttribute('data-phase')).toBe('creating')
      expect(progress()?.textContent).toContain('Lexware Office')
      expect(progress()?.textContent).toContain('1 line')

      created({ id: 'inv-1', resourceUri: 'x' })
      await flushPromises()
      expect(progress()?.getAttribute('data-phase')).toBe('recording')

      recorded({ externalId: 'inv-1' })
      await flushPromises()
      expect(progress()).toBeNull()
      expect(wrapper.find('[data-test="invoice-sent"]').exists()).toBe(true)
    })

    it('closes the dialog on a failed send, so the error can be read', async () => {
      let refuse!: (e: unknown) => void
      createDraftInvoice.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
      const wrapper = mountOnPage()
      await flushPromises()
      await wrapper.find('[data-test="invoice-send"]').trigger('click')
      await flushPromises()
      expect(progress()).not.toBeNull()

      refuse(new InvoiceApiError('server', 'down', 503))
      await flushPromises()
      expect(progress()).toBeNull()
      expect(wrapper.find('[data-test="invoice-error"]').exists()).toBe(true)
    })

    it('stays open on Escape: a send cannot be called back', async () => {
      createDraftInvoice.mockReturnValue(new Promise(() => {}))
      const wrapper = mountOnPage()
      await flushPromises()
      await wrapper.find('[data-test="invoice-send"]').trigger('click')
      await flushPromises()
      pressEscape(progress()!)
      await flushPromises()
      expect(progress()).not.toBeNull()
    })

    it('says so when the tool is slow', async () => {
      createDraftInvoice.mockReturnValue(new Promise(() => {}))
      const wrapper = mountOnPage()
      await flushPromises()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      await wrapper.find('[data-test="invoice-send"]').trigger('click')
      await flushPromises()
      const slow = () => document.body.querySelector('[data-test="invoice-progress-slow"]')
      expect(slow()).toBeNull()
      await vi.advanceTimersByTimeAsync(SLOW_SEND_MS)
      expect(slow()?.textContent).toContain('Lexware Office')
    })
  })
})
