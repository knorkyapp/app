import { describe, it, expect, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { i18n } from '@/i18n'
import SkipLink from './SkipLink.vue'

// The shell's first children: the link, then something else focusable, then <main id="main">.
const Shell = (withCards: boolean) =>
  defineComponent({
    render: () =>
      h('div', [
        h(SkipLink),
        h('button', { id: 'titlebar-button' }, 'title'),
        h('main', { id: 'main', tabindex: -1 }, [
          withCards
            ? h('ul', [
                h('li', { 'data-task-card': 'a', tabindex: -1 }),
                h('li', { 'data-task-card': 'b', tabindex: 0 }),
              ])
            : null,
        ]),
      ]),
  })

let wrapper: VueWrapper | undefined
afterEach(() => wrapper?.unmount())

function mountShell(withCards: boolean) {
  wrapper = mount(Shell(withCards), { attachTo: document.body, global: { plugins: [i18n] } })
  return wrapper
}

describe('SkipLink', () => {
  it('skip_link_is_the_first_tab_stop', () => {
    const w = mountShell(false)
    const focusables = w.element.querySelectorAll('a[href], button, [tabindex="0"]')
    const link = w.find('a').element
    expect(focusables[0]).toBe(link)
    expect(link.getAttribute('href')).toBe('#main')
    expect(link.textContent).toBe(i18n.global.t('a11y.skipToContent'))
  })

  it('it_moves_focus_to_the_main_content', async () => {
    const w = mountShell(false)
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    w.find('a').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(document.getElementById('main'))
  })

  it('on_the_tasks_page_it_lands_on_the_task_list', async () => {
    const w = mountShell(true)
    await w.find('a').trigger('click')
    expect(document.activeElement).toBe(document.querySelector('li[data-task-card][tabindex="0"]'))
  })
})
