import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import AiChatComposer from './AiChatComposer.vue'

describe('AiChatComposer', () => {
  it('sends on Enter and empties the box, but Shift+Enter is a new line', async () => {
    const wrapper = mount(AiChatComposer, { props: { busy: false } })
    const input = wrapper.find('[data-test="ai-chat-input"]')
    await input.setValue('A chart')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('send')).toBeUndefined()
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('send')).toEqual([['A chart']])
    expect((input.element as HTMLTextAreaElement).value).toBe('')
  })

  it('cannot send nothing', async () => {
    const wrapper = mount(AiChatComposer, { props: { busy: false } })
    expect(wrapper.find('[data-test="ai-chat-send"]').attributes('disabled')).toBeDefined()
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('stops the answer while one is coming', async () => {
    const wrapper = mount(AiChatComposer, { props: { busy: true } })
    expect(wrapper.find('[data-test="ai-chat-send"]').exists()).toBe(false)
    await wrapper.find('[data-test="ai-chat-stop"]').trigger('click')
    expect(wrapper.emitted('stop')).toHaveLength(1)
  })
})
