import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import LexwareContactPicker from './LexwareContactPicker.vue'

const searchContacts = vi.fn()
vi.mock('@/integrations/lexware/contacts', () => ({
  searchContacts: (...args: unknown[]) => searchContacts(...args),
}))

// No $t stub: vitest.setup.ts already installs the real i18n on every mount, so
// a stub here would only make the assertions disagree with the running app.

describe('LexwareContactPicker', () => {
  it('shows the linked contact and lets it be cleared', async () => {
    const wrapper = mount(LexwareContactPicker, {
      props: { modelValue: 'lex-1', linkedLabel: 'Acme GmbH' },
    })
    expect(wrapper.find('[data-test="lexware-linked"]').text()).toContain('Acme GmbH')
    await wrapper.find('[data-test="lexware-clear"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([null])
  })

  it('does not search for a term the API would reject', async () => {
    const wrapper = mount(LexwareContactPicker, { props: { modelValue: null } })
    await wrapper.find('[data-test="lexware-search"]').setValue('ac')
    await wrapper.find('[data-test="lexware-search-go"]').trigger('click')
    await flushPromises()
    expect(searchContacts).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="lexware-too-short"]').exists()).toBe(true)
  })

  it('lists results and emits the id of the picked one', async () => {
    searchContacts.mockResolvedValue([
      { id: 'lex-1', label: 'Acme GmbH', customerNumber: '10001' },
      { id: 'lex-2', label: 'Acme Holding', customerNumber: null },
    ])
    const wrapper = mount(LexwareContactPicker, { props: { modelValue: null } })
    await wrapper.find('[data-test="lexware-search"]').setValue('Acme')
    await wrapper.find('[data-test="lexware-search-go"]').trigger('click')
    await flushPromises()
    const rows = wrapper.findAll('[data-test="lexware-result"]')
    expect(rows).toHaveLength(2)
    await rows[1].trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['lex-2'])
    expect(wrapper.emitted('picked')?.[0]).toEqual(['Acme Holding'])
  })

  it('searches on Enter without letting the surrounding form submit', async () => {
    // The picker sits inside the client form, which carries an sr-only submit
    // button: an unprevented Enter is implicit form submission, so a search
    // would save the client and leave the page.
    searchContacts.mockResolvedValue([])
    const wrapper = mount(LexwareContactPicker, { props: { modelValue: null } })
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
    const wrapper = mount(LexwareContactPicker, { props: { modelValue: null } })
    await wrapper.find('[data-test="lexware-search"]').setValue('Nobody')
    await wrapper.find('[data-test="lexware-search-go"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="lexware-empty"]').exists()).toBe(true)
  })

  it('surfaces a failed search instead of showing an empty list', async () => {
    searchContacts.mockRejectedValue(new Error('offline'))
    const wrapper = mount(LexwareContactPicker, { props: { modelValue: null } })
    await wrapper.find('[data-test="lexware-search"]').setValue('Acme')
    await wrapper.find('[data-test="lexware-search-go"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="lexware-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="lexware-empty"]').exists()).toBe(false)
  })
})
