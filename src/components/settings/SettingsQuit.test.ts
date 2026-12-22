import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import { APP_NAME } from '@/config/app'

const world = vi.hoisted(() => ({ calls: [] as string[], desktop: true }))
vi.mock('@/storage', () => ({ isTauri: () => world.desktop }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string) => void world.calls.push(cmd),
}))

import { quitApp } from '@/utils/quitApp'
import SettingsQuit from './SettingsQuit.vue'

describe('SettingsQuit', () => {
  beforeEach(() => {
    world.calls = []
    world.desktop = true
    i18n.global.locale.value = 'en'
  })

  it('quits the whole app, through the desktop', async () => {
    const button = mount(SettingsQuit).get('[data-test="settings-quit"]')
    expect(button.text()).toBe(`Quit ${APP_NAME}`)
    await button.trigger('click')
    await vi.waitFor(() => expect(world.calls).toEqual(['quit_app']))
  })

  it('does nothing on the web', async () => {
    world.desktop = false
    await quitApp()
    expect(world.calls).toEqual([])
  })
})
