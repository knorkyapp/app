import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import NewerDatabaseActions from './NewerDatabaseActions.vue'

const calls: string[] = []
let updateView: { state: string; version?: string } = { state: 'idle' }

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    calls.push(cmd)
    if (cmd === 'update_status') return { enabled: true }
    if (cmd === 'update_check') return updateView
    if (cmd === 'update_download') return { state: 'ready', version: updateView.version }
    if (cmd === 'set_aside_newer_db') return '/data/knorky-schema-v19-20261218-141500.db'
    return null
  }),
}))

const ahead = { fileVersion: 19, buildVersion: 18 }

function mountIt() {
  return mount(NewerDatabaseActions, { props: { ahead }, attachTo: document.body })
}

describe('NewerDatabaseActions', () => {
  beforeEach(() => {
    calls.length = 0
    updateView = { state: 'idle' }
  })

  it('says when no newer version is published, and points at the download page', async () => {
    const wrapper = mountIt()
    await wrapper.find('[data-test="newer-db-update"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('No newer version is published yet')
    expect(wrapper.find('[data-test="newer-db-releases"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('downloads a published update and offers to install it', async () => {
    updateView = { state: 'available', version: '1.4.0' }
    const wrapper = mountIt()
    await wrapper.find('[data-test="newer-db-update"]').trigger('click')
    await flushPromises()

    const install = wrapper.find('[data-test="newer-db-install"]')
    expect(install.text()).toContain('1.4.0')
    await install.trigger('click')
    expect(calls).toContain('update_install')
    wrapper.unmount()
  })

  it('sets the file aside only once confirmed, then shows where it went', async () => {
    const wrapper = mountIt()
    await wrapper.find('[data-test="newer-db-set-aside"]').trigger('click')
    await flushPromises()
    expect(calls).not.toContain('set_aside_newer_db')

    const ok = document.querySelector<HTMLElement>('[data-test="confirm-ok"]')
    ok?.click()
    await flushPromises()

    expect(calls).toContain('set_aside_newer_db')
    expect(wrapper.text()).toContain('knorky-schema-v19-20261218-141500.db')
    await wrapper.find('[data-test="newer-db-restart"]').trigger('click')
    expect(calls).toContain('restart_app')
    wrapper.unmount()
  })
})
