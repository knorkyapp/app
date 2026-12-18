import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import { axeViolations } from '@/a11y/axeTesting'
import NoteTypeControl from './NoteTypeControl.vue'

afterEach(() => {
  i18n.global.locale.value = 'en'
})

function show(props: Record<string, unknown> = {}) {
  return mount(NoteTypeControl, {
    props: { name: 'note-type', modelValue: 'normal', ...props },
    attachTo: document.body,
  })
}

describe('NoteTypeControl', () => {
  it('lists both types as labelled radios under the given name', () => {
    const wrapper = show()
    const radios = wrapper.findAll('input[type="radio"]')
    expect(radios.map((r) => r.attributes('value'))).toEqual(['normal', 'encrypted'])
    expect(radios.every((r) => r.attributes('name') === 'note-type')).toBe(true)
    expect(radios.every((r) => r.attributes('autocomplete') === 'off')).toBe(true)
    expect(wrapper.findAll('label').map((l) => l.text())).toEqual(['Normal', 'Encrypted'])
    expect(wrapper.find('[data-test="note-type-reason"]').exists()).toBe(false)
  })

  it('emits a pick', async () => {
    const wrapper = show()
    await wrapper.get('input[value="encrypted"]').setValue(true)
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['encrypted'])
  })

  it('disables the encrypted choice and says why', () => {
    const wrapper = show({ encryptedDisabled: true })
    const encrypted = wrapper.get('input[value="encrypted"]')
    expect(encrypted.attributes('disabled')).toBeDefined()
    expect(wrapper.get('input[value="normal"]').attributes('disabled')).toBeUndefined()
    const reason = wrapper.get('[data-test="note-type-reason"]')
    expect(reason.text()).toBe('Encrypted notes need a secure (https) connection.')
    expect(encrypted.attributes('aria-describedby')).toBe(reason.attributes('id'))
  })

  it('is in German', () => {
    i18n.global.locale.value = 'de'
    const wrapper = show({ encryptedDisabled: true })
    expect(wrapper.findAll('label').map((l) => l.text())).toEqual(['Normal', 'Verschlüsselt'])
    expect(wrapper.get('[data-test="note-type-reason"]').text()).toBe(
      'Verschlüsselte Notizen brauchen eine sichere Verbindung (https).',
    )
  })

  it('has nothing axe finds wrong', async () => {
    expect(await axeViolations(show({ encryptedDisabled: true }).element)).toEqual([])
  })
})
