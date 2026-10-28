import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { TaxType } from '@/domain/types'
import ClientInvoicingFields from './ClientInvoicingFields.vue'

const fetchTaxRequirement = vi.fn()
vi.mock('@/integrations/lexware/profile', () => ({
  fetchTaxRequirement: () => fetchTaxRequirement(),
}))

// Which tools have a token on this computer.
const tokens = new Set<string>()
const secretReads: string[] = []
vi.mock('@/integrations/secrets', () => ({
  getSecret: async (account: string) => {
    secretReads.push(account)
    return tokens.has(account) ? 'token' : null
  },
}))

// The picker searches the tool; here it only has to report a pick. Built in
// the factory: `vi.mock` runs before anything declared in this file.
vi.mock('@/components/settings/InvoiceContactPicker.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue')
  return {
    default: define({
      props: {
        modelValue: { type: String, default: null },
        linkedLabel: String,
        provider: { type: Object, required: true },
      },
      emits: ['update:modelValue', 'picked'],
      setup:
        (props, { emit }) =>
        () =>
          render('button', {
            'data-test': props.provider.id === 'lexware' ? 'pick' : `pick-${props.provider.id}`,
            onClick: () => {
              emit('update:modelValue', `${props.provider.id}-1`)
              emit('picked', 'Keepthescore')
            },
          }),
    }),
  }
})

function mountFields(start: TaxType = 'net') {
  const taxType = ref<TaxType>(start)
  const sevdesk = ref<string | null>(null)
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(ClientInvoicingFields, {
          taxType: taxType.value,
          'onUpdate:taxType': (v: TaxType) => (taxType.value = v),
          taxRatePercentage: 19,
          lexwareContactId: null,
          sevdeskContactId: sevdesk.value,
          'onUpdate:sevdeskContactId': (v: string | null) => (sevdesk.value = v),
          easybillCustomerId: null,
        }),
    }),
  )
  return { wrapper, taxType, sevdesk }
}

describe('ClientInvoicingFields, other tools', () => {
  beforeEach(() => tokens.clear())

  it('shows a contact picker for each tool with a stored token', async () => {
    tokens.add('sevdesk')
    const { wrapper } = mountFields()
    await flushPromises()
    expect(wrapper.find('[data-test="pick"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="pick-sevdesk"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="pick-easybill"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('sevDesk customer')
  })

  it('saves the picked sevDesk contact on the client, without asking Lexware about tax', async () => {
    tokens.add('sevdesk')
    const { wrapper, sevdesk } = mountFields()
    await flushPromises()
    await wrapper.find('[data-test="pick-sevdesk"]').trigger('click')
    await flushPromises()
    expect(sevdesk.value).toBe('sevdesk-1')
    expect(fetchTaxRequirement).not.toHaveBeenCalled()
  })
})

describe('ClientInvoicingFields', () => {
  beforeEach(() => fetchTaxRequirement.mockReset())

  /** What the user had to do by hand: a small business can only invoice VAT-free. */
  it('switches to VAT-free on connecting a customer of a small business, and says why', async () => {
    fetchTaxRequirement.mockResolvedValue({ taxType: 'vatfree', reason: 'smallBusiness' })
    const { wrapper, taxType } = mountFields('net')

    await wrapper.find('[data-test="pick"]').trigger('click')
    await flushPromises()

    expect(taxType.value).toBe('vatfree')
    expect(wrapper.find('[data-test="client-tax-note"]').text()).toContain('small business')
  })

  it("takes the account's own pricing otherwise", async () => {
    fetchTaxRequirement.mockResolvedValue({ taxType: 'gross', reason: 'account' })
    const { wrapper, taxType } = mountFields('net')

    await wrapper.find('[data-test="pick"]').trigger('click')
    await flushPromises()

    expect(taxType.value).toBe('gross')
    expect(wrapper.find('[data-test="client-tax-note"]').text()).toContain('Gross')
  })

  it('leaves the choice alone when Lexware cannot say, or already agrees', async () => {
    fetchTaxRequirement.mockResolvedValue(null)
    const unknown = mountFields('net')
    await unknown.wrapper.find('[data-test="pick"]').trigger('click')
    await flushPromises()
    expect(unknown.taxType.value).toBe('net')
    expect(unknown.wrapper.find('[data-test="client-tax-note"]').exists()).toBe(false)

    fetchTaxRequirement.mockResolvedValue({ taxType: 'vatfree', reason: 'smallBusiness' })
    const agrees = mountFields('vatfree')
    await agrees.wrapper.find('[data-test="pick"]').trigger('click')
    await flushPromises()
    expect(agrees.wrapper.find('[data-test="client-tax-note"]').exists()).toBe(false)
  })

  it('asks Lexware nothing just by opening', async () => {
    mountFields('net')
    await flushPromises()
    expect(fetchTaxRequirement).not.toHaveBeenCalled()
  })
})

describe('ClientInvoicingFields, feature switch off', () => {
  beforeEach(() => tokens.clear())

  it('reads no keychain at all, as before there were other tools', async () => {
    vi.stubEnv('VITE_FEATURES', '')
    secretReads.length = 0
    mountFields()
    await flushPromises()
    expect(secretReads).toEqual([])
  })

  it('offers only Lexware Office, even with a sevDesk token', async () => {
    vi.stubEnv('VITE_FEATURES', '')
    tokens.add('sevdesk')
    const { wrapper } = mountFields()
    await flushPromises()
    expect(wrapper.find('[data-test="pick"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="pick-sevdesk"]').exists()).toBe(false)
  })
})
