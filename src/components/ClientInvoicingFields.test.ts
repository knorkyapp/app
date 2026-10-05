import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { TaxType } from '@/domain/types'
import ClientInvoicingFields from './ClientInvoicingFields.vue'

const fetchTaxRequirement = vi.fn()
vi.mock('@/integrations/lexware/profile', () => ({
  fetchTaxRequirement: () => fetchTaxRequirement(),
}))

// The picker searches Lexware; here it only has to report a pick. Built in
// the factory: `vi.mock` runs before anything declared in this file.
vi.mock('@/components/settings/LexwareContactPicker.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue')
  return {
    default: define({
      props: { modelValue: { type: String, default: null }, linkedLabel: String },
      emits: ['update:modelValue', 'picked'],
      setup:
        (_, { emit }) =>
        () =>
          render('button', {
            'data-test': 'pick',
            onClick: () => {
              emit('update:modelValue', 'lex-1')
              emit('picked', 'Keepthescore')
            },
          }),
    }),
  }
})

function mountFields(start: TaxType = 'net') {
  const taxType = ref<TaxType>(start)
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(ClientInvoicingFields, {
          taxType: taxType.value,
          'onUpdate:taxType': (v: TaxType) => (taxType.value = v),
          taxRatePercentage: 19,
          lexwareContactId: null,
        }),
    }),
  )
  return { wrapper, taxType }
}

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
