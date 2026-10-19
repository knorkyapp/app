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
  const download = vi.spyOn(store, 'download').mockResolvedValue()
  return { wrapper: mount(UpdateIndicator), install, download }
}

const item = (wrapper: ReturnType<typeof setup>['wrapper']) =>
  wrapper.get('[data-test="update-status"]')

describe('UpdateIndicator', () => {
  it('shows nothing while there is no new version', () => {
    expect(setup({ state: 'idle' }).wrapper.html()).toBe('<!--v-if-->')
  })

  it('announces a new version and downloads it on click, not before', async () => {
    const { wrapper, download, install } = setup({ state: 'available', version: '0.2.0' })
    expect(download).not.toHaveBeenCalled()
    const button = item(wrapper)
    expect(button.text()).toBe('Update 0.2.0 – Download')
    expect(button.attributes('title')).toContain('0.2.0')
    await button.trigger('click')
    expect(download).toHaveBeenCalledOnce()
    expect(install).not.toHaveBeenCalled()
  })

  it('says it is downloading, and ignores clicks meanwhile', async () => {
    const { wrapper, download, install } = setup({ state: 'downloading', version: '0.2.0' })
    const button = item(wrapper)
    expect(button.text()).toBe('Downloading update…')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(download).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
  })

  it('offers the restart, naming the version in its tooltip', async () => {
    const { wrapper, install } = setup({ state: 'ready', version: '0.2.0' })
    const button = item(wrapper)
    expect(button.text()).toBe('Update ready – Restart')
    expect(button.attributes('title')).toContain('0.2.0')
    await button.trigger('click')
    expect(install).toHaveBeenCalledOnce()
  })

  it('ignores clicks while installing', async () => {
    const { wrapper, install } = setup({ state: 'installing' })
    const button = item(wrapper)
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
      const ready = item(setup({ state: 'ready', version: '0.2.0' }).wrapper)
      expect(ready.text()).toBe('Restart')
      expect(ready.attributes('aria-label')).toBe('Update ready – Restart')
      const available = item(setup({ state: 'available', version: '0.2.0' }).wrapper)
      expect(available.text()).toBe('Download')
      expect(available.attributes('aria-label')).toBe('Update 0.2.0 – Download')
    })
  })
})
