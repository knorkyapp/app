import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useUpdateStore } from '@/stores/update'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import UpdateIndicator from './UpdateIndicator.vue'

function setup(view: ReturnType<typeof useUpdateStore>['view']) {
  setActivePinia(createPinia())
  const store = useUpdateStore()
  store.view = view
  const install = vi.spyOn(store, 'install').mockResolvedValue()
  return { wrapper: mount(UpdateIndicator), install }
}

describe('UpdateIndicator', () => {
  it('shows nothing unless an update is ready or installing', () => {
    expect(setup({ state: 'idle' }).wrapper.html()).toBe('<!--v-if-->')
    expect(setup({ state: 'downloading', version: '0.2.0' }).wrapper.html()).toBe('<!--v-if-->')
  })

  it('offers the restart, naming the version in its tooltip', async () => {
    const { wrapper, install } = setup({ state: 'ready', version: '0.2.0' })
    const button = wrapper.get('[data-test="update-ready"]')
    expect(button.text()).toBe('Update ready – Restart')
    expect(button.attributes('title')).toContain('0.2.0')
    await button.trigger('click')
    expect(install).toHaveBeenCalledOnce()
  })

  it('ignores clicks while installing', async () => {
    const { wrapper, install } = setup({ state: 'installing' })
    const button = wrapper.get('[data-test="update-ready"]')
    expect(button.text()).toBe('Updating…')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(install).not.toHaveBeenCalled()
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
          addEventListener: () => {},
          removeEventListener: () => {},
        })),
      )
      __resetIsPhone()
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      __resetIsPhone()
    })

    it('says it in one word, the full words in its label', () => {
      const button = setup({ state: 'ready', version: '0.2.0' }).wrapper.get(
        '[data-test="update-ready"]',
      )
      expect(button.text()).toBe('Restart')
      expect(button.attributes('aria-label')).toBe('Update ready – Restart')
    })
  })
})
