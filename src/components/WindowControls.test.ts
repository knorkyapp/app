import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

const controls = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
}))
vi.mock('@/composables/useWindowControls', () => ({ useWindowControls: () => controls }))

import WindowControls from './WindowControls.vue'

describe('WindowControls', () => {
  it('minimizes, maximizes and closes the window', async () => {
    const wrapper = mount(WindowControls)
    await wrapper.get('[data-test="win-min"]').trigger('click')
    await wrapper.get('[data-test="win-max"]').trigger('click')
    await wrapper.get('[data-test="win-close"]').trigger('click')
    expect(controls.minimize).toHaveBeenCalledTimes(1)
    expect(controls.toggleMaximize).toHaveBeenCalledTimes(1)
    expect(controls.close).toHaveBeenCalledTimes(1)
  })

  it('names each button in the app language', () => {
    const titles = mount(WindowControls)
      .findAll('button')
      .map((b) => b.attributes('title'))
    expect(titles).toHaveLength(3)
    for (const t of titles) expect(t).not.toMatch(/^window\./)
  })
})
