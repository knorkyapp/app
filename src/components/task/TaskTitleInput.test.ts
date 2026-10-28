import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import TaskTitleInput from './TaskTitleInput.vue'

// jsdom lays nothing out, so each test says how tall the content is.
function fakeScrollHeight(el: Element, px: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => px })
}

function mountWith(ghost: string) {
  return mount(TaskTitleInput, {
    props: { modelValue: '#ENG-555', ghost },
    global: { plugins: [i18n] },
  })
}

describe('TaskTitleInput', () => {
  it('grows to show the whole completion, not only the typed text', async () => {
    const wrapper = mountWith('')
    const input = wrapper.find('[data-test="task-title-input"]')
    fakeScrollHeight(input.element, 24)

    await wrapper.setProps({ ghost: ' A long issue title that wraps onto three lines' })
    fakeScrollHeight(wrapper.find('[data-test="task-title-ghost"]').element, 72)
    wrapper.vm.autosize()

    expect((input.element as HTMLTextAreaElement).style.height).toBe('72px')
  })

  it('sizes itself again when the completion appears or goes', async () => {
    const wrapper = mountWith('')
    const input = wrapper.find('[data-test="task-title-input"]')
    fakeScrollHeight(input.element, 24)
    // the mirror is created by the prop change, so its height is set on the prototype
    fakeScrollHeight(HTMLDivElement.prototype, 72)
    try {
      await wrapper.setProps({ ghost: ' A long issue title' })
      expect((input.element as HTMLTextAreaElement).style.height).toBe('72px')

      await wrapper.setProps({ ghost: '' })
      expect((input.element as HTMLTextAreaElement).style.height).toBe('24px')
    } finally {
      delete (HTMLDivElement.prototype as { scrollHeight?: number }).scrollHeight
    }
  })
})
