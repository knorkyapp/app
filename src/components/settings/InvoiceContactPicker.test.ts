import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { i18n } from '@/i18n'
import InvoiceContactPicker from './InvoiceContactPicker.vue'
import { lexwareProvider } from '@/integrations/lexware/provider'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const searchContacts = vi.fn()
vi.mock('@/integrations/lexware/contacts', () => ({
  searchContacts: (...args: unknown[]) => searchContacts(...args),
}))

afterEach(() => {
  i18n.global.locale.value = 'en'
})

const linked = { modelValue: 'lex-1', linkedLabel: 'Acme GmbH' }

describe('InvoiceContactPicker', () => {
  it('shows the linked customer and offers no search while one is linked', () => {
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { ...linked, provider: lexwareProvider },
    })
    expect(wrapper.find('[data-test="lexware-linked"]').text()).toBe('Acme GmbH')
    expect(wrapper.find('[data-test="lexware-connect"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="lexware-search"]').exists()).toBe(false)
  })

  it('never shows the internal id when the name is not known', async () => {
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { modelValue: 'lex-internal-id', provider: lexwareProvider },
    })
    const linkedText = wrapper.find('[data-test="lexware-linked"]').text()
    expect(linkedText).toBe('Connected to a Lexware Office customer')

    await wrapper.find('[data-test="lexware-clear"]').trigger('click')
    const dialog = wrapper.find('[data-test="confirm-dialog"]').text()
    expect(dialog).toContain('its Lexware Office customer')
    expect(dialog).not.toContain('lex-internal-id')
  })

  it('says it is connected in German too', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { modelValue: 'lex-internal-id', provider: lexwareProvider },
    })
    expect(wrapper.find('[data-test="lexware-linked"]').text()).toBe(
      'Mit einem Kunden in Lexware Office verknüpft',
    )
  })

  it('asks before disconnecting, and says what that changes', async () => {
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { ...linked, provider: lexwareProvider },
    })
    await wrapper.find('[data-test="lexware-clear"]').trigger('click')

    const dialog = wrapper.find('[data-test="confirm-dialog"]')
    expect(dialog.text()).toContain('Acme GmbH')
    expect(dialog.text()).toContain('cannot create Lexware Office invoices')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([null])
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it('keeps the customer when the disconnect is cancelled', async () => {
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { ...linked, provider: lexwareProvider },
    })
    await wrapper.find('[data-test="lexware-clear"]').trigger('click')
    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
  })

  it('asks in German too', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { ...linked, provider: lexwareProvider },
    })
    expect(wrapper.find('[data-test="lexware-clear"]').text()).toBe('Trennen')
    await wrapper.find('[data-test="lexware-clear"]').trigger('click')
    expect(wrapper.find('[data-test="confirm-dialog"]').text()).toContain(
      'Kunden in Lexware Office trennen?',
    )
  })

  it('searches in a dialog and links the picked customer', async () => {
    searchContacts.mockResolvedValue([{ id: 'lex-2', label: 'Acme Holding', customerNumber: null }])
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { modelValue: null, provider: lexwareProvider },
    })
    expect(wrapper.find('[data-test="lexware-search-modal"]').exists()).toBe(false)

    await wrapper.find('[data-test="lexware-connect"]').trigger('click')
    expect(wrapper.find('[data-test="lexware-search-modal"]').exists()).toBe(true)
    await wrapper.find('[data-test="lexware-search"]').setValue('Acme')
    await wrapper.find('[data-test="lexware-search-go"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="lexware-result"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['lex-2'])
    expect(wrapper.emitted('picked')?.[0]).toEqual(['Acme Holding'])
    expect(wrapper.find('[data-test="lexware-search-modal"]').exists()).toBe(false)
  })
})

describe('InvoiceContactPicker, another tool', () => {
  it('names sevDesk, not Lexware, when nothing is linked', async () => {
    const { sevdeskProvider } = await import('@/integrations/sevdesk/provider')
    const wrapper = mountAttached(InvoiceContactPicker, {
      props: { modelValue: null, provider: sevdeskProvider },
    })
    expect(wrapper.text()).toContain('sevDesk')
    expect(wrapper.text()).not.toContain('Lexware')
  })
})
