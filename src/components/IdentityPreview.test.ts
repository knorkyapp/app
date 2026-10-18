import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import IdentityPreview from './IdentityPreview.vue'

const avatar = (props: Record<string, unknown>) =>
  mount(IdentityPreview, {
    props: { color: '#3257e8', placeholder: 'Name', name: '', ...props },
  })
    .find('.preview-dot')
    .text()

describe('IdentityPreview', () => {
  it('shows the icon when one is set', () => {
    expect(avatar({ name: 'Acme', icon: '🏢' })).toBe('🏢')
  })

  it('shows the name’s first letter when no icon is set, as the sidebar does', () => {
    expect(avatar({ name: 'acme', icon: '' })).toBe('A')
    expect(avatar({ name: 'acme', icon: '  ' })).toBe('A')
    expect(avatar({ name: 'acme' })).toBe('A')
  })

  it('keeps the avatar from collapsing while there is no name yet', () => {
    expect(avatar({ name: '', icon: '' })).toBe('·')
  })

  it('stands in the placeholder for an empty name', () => {
    const w = mount(IdentityPreview, {
      props: { color: '#3257e8', placeholder: 'Client name', name: '' },
    })
    expect(w.find('.preview-name').text()).toBe('Client name')
  })
})
