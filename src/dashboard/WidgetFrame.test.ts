import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import WidgetFrame from './WidgetFrame.vue'
import type { Widget } from './widget'

// an unreadable spec: the frame shows the problem and renders no chart
const widget: Widget = {
  id: 'w1',
  title: 'Hours',
  layout: { x: 0, y: 0, w: 6, h: 3 },
  catalogVersion: 1,
  spec: null,
}

function mountFrame(props: Record<string, unknown>) {
  return mount(WidgetFrame, {
    props: { widget, ...props },
    global: { plugins: [createPinia()] },
  })
}

describe('WidgetFrame pin', () => {
  it('has no pin button unless the page allows it', () => {
    expect(mountFrame({}).find('[data-test="widget-pin"]').exists()).toBe(false)
  })

  it('puts an unpinned widget at the top of client pages', async () => {
    const wrapper = mountFrame({ pinnable: true, pinned: false })
    const pin = wrapper.get('[data-test="widget-pin"]')
    expect(pin.attributes('aria-pressed')).toBe('false')
    expect(pin.attributes('aria-label')).toBe('Show Hours at the top of client pages')
    await pin.trigger('click')
    expect(wrapper.emitted('pin')).toEqual([['w1', true]])
  })

  it('takes a pinned widget off client pages', async () => {
    const wrapper = mountFrame({ pinnable: true, pinned: true })
    const pin = wrapper.get('[data-test="widget-pin"]')
    expect(pin.attributes('aria-pressed')).toBe('true')
    await pin.trigger('click')
    expect(wrapper.emitted('pin')).toEqual([['w1', false]])
  })
})
