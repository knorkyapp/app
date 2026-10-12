import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import EditorHeader from './EditorHeader.vue'

const mountHead = (props: Record<string, unknown>) =>
  mount(EditorHeader, {
    props: { title: 'New client', ...props },
    slots: { default: '<button class="cta" data-test="go">Add</button>' },
    global: { plugins: [i18n] },
  })

describe('EditorHeader', () => {
  it('shows the title and the page button', () => {
    const head = mountHead({})
    expect(head.find('h1').text()).toBe('New client')
    expect(head.find('[data-test="go"]').exists()).toBe(true)
  })

  it('stacks on a phone when there is a subtitle, so the button cannot squeeze it', () => {
    const head = mountHead({ subtitle: 'Set name, colour and billing.' })
    expect(head.find('p').text()).toBe('Set name, colour and billing.')
    expect(head.find('[data-test="editor-head"]').classes()).toContain('stacked')
  })

  it('keeps a bare title beside its button', () => {
    const head = mountHead({})
    expect(head.find('p').exists()).toBe(false)
    expect(head.find('[data-test="editor-head"]').classes()).not.toContain('stacked')
  })

  it('shows the saved flag only after a save', async () => {
    const head = mountHead({})
    expect(head.find('[data-test="saved-flag"]').exists()).toBe(false)
    await head.setProps({ saved: true })
    expect(head.find('[data-test="saved-flag"]').text()).toBe('Saved')
  })
})
