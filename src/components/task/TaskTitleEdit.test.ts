import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { i18n } from '@/i18n'
import type { Task } from '@/domain/types'
import TaskTitleEdit from './TaskTitleEdit.vue'

const task = { id: 't1', title: 'Write report' } as Task

describe('TaskTitleEdit', () => {
  it('the_title_is_a_button_that_starts_the_rename', async () => {
    const wrapper = mount(TaskTitleEdit, {
      props: { task },
      global: { plugins: [createPinia(), i18n] },
    })
    const title = wrapper.find('[data-test="drawer-title"]')
    expect(title.element.tagName).toBe('BUTTON')
    expect(title.attributes('type')).toBe('button')
    expect(title.element.textContent).toBe('Write report') // pre-wrap: no stray blanks

    await title.trigger('click')
    expect(wrapper.find('textarea').exists()).toBe(true)
  })
})
