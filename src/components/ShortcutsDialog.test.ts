import { describe, it, expect, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { useUiStore } from '@/stores/ui'
import { useKeymapStore } from '@/stores/keymap'
import { formatBindingText } from '@/keymap/format'
import { isMacPlatform } from '@/keymap/stroke'
import ShortcutsDialog from './ShortcutsDialog.vue'
import { cleanUpAfterEach, mountAttached, settle } from './ui/dialogTesting'

cleanUpAfterEach()

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings/keymap', component: { template: '<div />' } },
  ],
})

describe('ShortcutsDialog', () => {
  let pinia: Pinia
  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    await router.push('/')
    await router.isReady()
  })

  async function open() {
    useUiStore().openShortcuts()
    const wrapper = mountAttached(ShortcutsDialog, { global: { plugins: [pinia, router] } })
    await settle()
    return wrapper
  }

  it('lists_every_command_with_its_shortcut', async () => {
    const wrapper = await open()
    const row = (id: string) => wrapper.get(`[data-test="shortcut-row-${id}"]`)

    expect(wrapper.text()).toContain('Keyboard shortcuts')
    expect(row('shortcuts.show').get('kbd').text()).toBe(
      formatBindingText('mod-slash', isMacPlatform()),
    )
    expect(row('palette.open').get('kbd').text()).toBe(formatBindingText('mod-k', isMacPlatform()))
    expect(row('palette.open').text()).toContain('Command palette')
  })

  it('shows a dash for a command with no shortcut', async () => {
    useKeymapStore().applyText(
      '[{"keys":"mod-slash","command":null},{"keys":"mod-shift-7","command":null}]',
      {
        commands: new Set(['shortcuts.show']),
        globalCapable: new Set(),
      },
    )
    const wrapper = await open()
    const row = wrapper.get('[data-test="shortcut-row-shortcuts.show"]')
    expect(row.find('kbd').exists()).toBe(false)
    expect(row.text()).toContain('—')
  })

  it('hides_desktop_only_commands_on_the_web', async () => {
    const wrapper = await open()
    expect(wrapper.find('[data-test="shortcut-row-app.quit"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="shortcut-row-nav.issues"]').exists()).toBe(false)
  })

  it('the_change_link_goes_to_the_keymap_settings_and_closes', async () => {
    const ui = useUiStore()
    const wrapper = await open()
    const link = wrapper.get('[data-test="shortcuts-change"]')
    expect(link.text()).toBe('Change shortcuts')
    await link.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings/keymap')
    expect(ui.shortcutsOpen).toBe(false)
  })
})
