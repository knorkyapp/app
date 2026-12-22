import { describe, it, expect, afterEach, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { tabTo } from '@/components/ui/tooltipTesting'

enableAutoUnmount(afterEach)

const controls = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
}))
vi.mock('@/composables/useWindowControls', () => ({ useWindowControls: () => controls }))

const maximized = ref(false)
vi.mock('@/composables/useWindowMaximized', () => ({ useWindowMaximized: () => maximized }))

import WindowControls from './WindowControls.vue'

describe('WindowControls', () => {
  it('minimizes, maximizes and closes the window', async () => {
    const wrapper = mountAttached(WindowControls)
    await wrapper.get('[data-test="win-min"]').trigger('click')
    await wrapper.get('[data-test="win-max"]').trigger('click')
    await wrapper.get('[data-test="win-close"]').trigger('click')
    expect(controls.minimize).toHaveBeenCalledTimes(1)
    expect(controls.toggleMaximize).toHaveBeenCalledTimes(1)
    expect(controls.close).toHaveBeenCalledTimes(1)
  })

  it('names each button in the app language', () => {
    const names = mountAttached(WindowControls)
      .findAll('button')
      .map((b) => b.attributes('aria-label'))
    expect(names).toEqual(['Minimize', 'Maximize', 'Close'])
    // the buttons carry no title: the tooltip shows the name instead
    expect(mountAttached(WindowControls).findAll('button[title]')).toHaveLength(0)
  })

  it('offers to restore the window while it is maximized', async () => {
    const wrapper = mountAttached(WindowControls)
    const button = wrapper.get('[data-test="win-max"]')
    expect(wrapper.find('[data-test="win-restore-icon"]').exists()).toBe(false)

    maximized.value = true
    await nextTick()
    expect(button.attributes('aria-label')).toBe('Restore')
    expect(wrapper.find('[data-test="win-restore-icon"]').exists()).toBe(true)

    maximized.value = false
    await nextTick()
    expect(button.attributes('aria-label')).toBe('Maximize')
    expect(wrapper.find('[data-test="win-restore-icon"]').exists()).toBe(false)
  })

  it('shows a button name as a tooltip when it is focused', async () => {
    const wrapper = mountAttached(WindowControls)
    tabTo(wrapper.get<HTMLElement>('[data-test="win-close"]').element)
    await vi.waitFor(() => {
      expect(document.body.querySelector('.app-tooltip')?.textContent).toContain('Close')
    })
  })
})
