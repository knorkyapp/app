import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useUpdateStore, type CheckResult, type UpdateView } from '@/stores/update'
import AppUpdateRow from './AppUpdateRow.vue'

function setup(state: { view?: UpdateView; lastCheck?: CheckResult | null; checking?: boolean }) {
  setActivePinia(createPinia())
  const store = useUpdateStore()
  store.currentVersion = '0.1.0'
  store.view = state.view ?? { state: 'idle' }
  store.lastCheck = state.lastCheck ?? null
  store.checking = state.checking ?? false
  const check = vi.spyOn(store, 'check').mockResolvedValue()
  const install = vi.spyOn(store, 'install').mockResolvedValue()
  const download = vi.spyOn(store, 'download').mockResolvedValue()
  return { wrapper: mount(AppUpdateRow), check, install, download }
}

describe('AppUpdateRow', () => {
  it('shows the version and checks on request', async () => {
    const { wrapper, check } = setup({})
    expect(wrapper.text()).toContain('Version 0.1.0')
    await wrapper.get('[data-test="update-check"]').trigger('click')
    expect(check).toHaveBeenCalledWith(true)
  })

  it('says when the app is up to date', () => {
    const { wrapper } = setup({ lastCheck: { kind: 'upToDate' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe('Up to date')
  })

  it('says why a check failed', () => {
    const { wrapper } = setup({ lastCheck: { kind: 'failed', error: 'offline' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe(
      'Could not check for updates: offline',
    )
  })

  it('says that a development build does not update', () => {
    const { wrapper } = setup({ lastCheck: { kind: 'off' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe(
      'Updates are off in a development build.',
    )
  })

  it('cannot start a second check while one runs', () => {
    const { wrapper } = setup({ checking: true })
    const button = wrapper.get('[data-test="update-check"]')
    expect(button.text()).toBe('Checking…')
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('offers the restart once an update is ready', async () => {
    const { wrapper, install } = setup({ view: { state: 'ready', version: '0.2.0' } })
    expect(wrapper.find('[data-test="update-check"]').exists()).toBe(false)
    await wrapper.get('[data-test="update-restart"]').trigger('click')
    expect(install).toHaveBeenCalledOnce()
  })

  it('names the version being downloaded', () => {
    const { wrapper } = setup({ view: { state: 'downloading', version: '0.2.0' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe('Downloading version 0.2.0…')
  })

  it('offers the download of an announced version, and still lets you check again', async () => {
    const { wrapper, download, check } = setup({ view: { state: 'available', version: '0.2.0' } })
    await wrapper.get('[data-test="update-download"]').trigger('click')
    expect(download).toHaveBeenCalledOnce()
    const again = wrapper.get('[data-test="update-check"]')
    expect(again.attributes('disabled')).toBeUndefined()
    await again.trigger('click')
    expect(check).toHaveBeenCalledWith(true)
  })
})
