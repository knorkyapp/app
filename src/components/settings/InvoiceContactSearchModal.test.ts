import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import InvoiceContactSearchModal from './InvoiceContactSearchModal.vue'
import { lexwareProvider } from '@/integrations/lexware/provider'

const searchContacts = vi.fn()
vi.mock('@/integrations/lexware/contacts', () => ({
  searchContacts: (...args: unknown[]) => searchContacts(...args),
}))

// No $t stub: vitest.setup.ts already installs the real i18n on every mount, so
// a stub here would only make the assertions disagree with the running app.

async function search(term: string) {
  const wrapper = mount(InvoiceContactSearchModal, { props: { provider: lexwareProvider } })
  await wrapper.find('[data-test="lexware-search"]').setValue(term)
  await wrapper.find('[data-test="lexware-search-go"]').trigger('click')
  await flushPromises()
  return wrapper
}

describe('InvoiceContactSearchModal', () => {
  it('does not search for a term the API would reject', async () => {
    searchContacts.mockReset()
    const wrapper = await search('ac')
    expect(searchContacts).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="lexware-too-short"]').exists()).toBe(true)
  })

  it('lists each result by name and number, and emits the picked one', async () => {
    const acme = { id: 'lex-1', label: 'Acme GmbH', customerNumber: '10001' }
    const holding = { id: 'lex-2', label: 'Acme Holding', customerNumber: null }
    searchContacts.mockResolvedValue([acme, holding])
    const wrapper = await search('Acme')

    const rows = wrapper.findAll('[data-test="lexware-result"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.name').text()).toBe('Acme GmbH')
    expect(rows[0].text()).toContain('Customer no. 10001')
    expect(rows[1].find('.name').text()).toBe('Acme Holding')
    expect(wrapper.find('[data-test="lexware-pick-hint"]').exists()).toBe(true)

    await rows[1].trigger('click')
    expect(wrapper.emitted('pick')?.[0]).toEqual([holding])
  })

  it('searches on Enter without letting the surrounding form submit', async () => {
    // The dialog is rendered inside the client form, which carries an sr-only
    // submit button: an unprevented Enter is implicit form submission, so a
    // search would save the client and leave the page.
    searchContacts.mockResolvedValue([])
    const wrapper = mount(InvoiceContactSearchModal, { props: { provider: lexwareProvider } })
    const input = wrapper.find('[data-test="lexware-search"]')
    await input.setValue('Acme')

    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.element.dispatchEvent(event)
    await flushPromises()

    expect(event.defaultPrevented).toBe(true)
    expect(searchContacts).toHaveBeenCalledWith('Acme')
  })

  it('shows a message when the search finds nothing', async () => {
    searchContacts.mockResolvedValue([])
    const wrapper = await search('Nobody')
    expect(wrapper.find('[data-test="lexware-empty"]').exists()).toBe(true)
  })

  it('surfaces a failed search instead of showing an empty list', async () => {
    searchContacts.mockRejectedValue(new Error('offline'))
    const wrapper = await search('Acme')
    expect(wrapper.find('[data-test="lexware-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="lexware-empty"]').exists()).toBe(false)
  })

  it('closes from the close button and from Escape', async () => {
    const wrapper = mount(InvoiceContactSearchModal, { props: { provider: lexwareProvider } })
    await wrapper.find('[data-test="lexware-search-close"]').trigger('click')
    await wrapper.find('[data-test="lexware-search-overlay"]').trigger('keyup', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(2)
  })
})

describe('InvoiceContactSearchModal, another tool', () => {
  it('names easybill in its title and its hints, never Lexware', async () => {
    const { easybillProvider } = await import('@/integrations/easybill/provider')
    const wrapper = mount(InvoiceContactSearchModal, { props: { provider: easybillProvider } })
    await wrapper.find('[data-test="easybill-search"]').setValue('ab')
    await wrapper.find('[data-test="easybill-search-go"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('easybill')
    expect(wrapper.text()).not.toContain('Lexware')
  })
})
