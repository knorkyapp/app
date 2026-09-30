import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { RouterLinkStub } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import WorkspaceMenu from './WorkspaceMenu.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      workspace: {
        addProject: 'Add project',
        settings: 'Workspace settings',
        menu: 'Workspace actions',
      },
      client: { add: 'Add client' },
    },
  },
})
function mountMenu() {
  return mount(WorkspaceMenu, {
    props: { workspaceId: 'w1' },
    global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub, teleport: true } },
  })
}

describe('WorkspaceMenu', () => {
  it('opens the menu on trigger click and shows the three actions', async () => {
    const w = mountMenu()
    expect(w.find('[data-test="ws-menu-add-project"]').exists()).toBe(false)
    await w.find('[data-test="workspace-menu-w1"]').trigger('click')
    expect(w.find('[data-test="ws-menu-add-project"]').exists()).toBe(true)
    expect(w.find('[data-test="ws-menu-add-client"]').exists()).toBe(true)
    expect(w.find('[data-test="ws-menu-settings"]').exists()).toBe(true)
  })

  it('emits add-project / add-client and links settings to the edit route', async () => {
    const w = mountMenu()
    await w.find('[data-test="workspace-menu-w1"]').trigger('click')
    await w.find('[data-test="ws-menu-add-project"]').trigger('click')
    expect(w.emitted('add-project')).toHaveLength(1)
    await w.find('[data-test="workspace-menu-w1"]').trigger('click')
    await w.find('[data-test="ws-menu-add-client"]').trigger('click')
    expect(w.emitted('add-client')).toHaveLength(1)
    await w.find('[data-test="workspace-menu-w1"]').trigger('click')
    expect(w.findComponent(RouterLinkStub).props('to')).toBe('/workspace/w1/edit')
  })
})
