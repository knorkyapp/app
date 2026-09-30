import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { providePanelBack, usePanelBack } from './panelBack'

const Content = defineComponent({
  setup() {
    const back = usePanelBack()
    back.value = { label: 'Back to issues', go: () => {} }
    return () => h('div', 'content')
  },
})

describe('panelBack', () => {
  it('hands the content’s control to the host that frames it', async () => {
    const Host = defineComponent({
      setup() {
        const back = providePanelBack()
        return () => h('div', [back.value?.label ?? 'none', h(Content)])
      },
    })

    const wrapper = mount(Host)
    // the content publishes as it mounts, so the host draws it on the next tick
    await nextTick()
    expect(wrapper.text()).toContain('Back to issues')
  })

  // Content should never have to ask whether anything is framing it — a bare
  // mount (a test, or a future host that draws no header) has to stay harmless.
  it('gives unhosted content a detached ref rather than nothing', () => {
    expect(() => mount(Content)).not.toThrow()
  })
})
