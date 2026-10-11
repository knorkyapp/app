import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { RouterLinkStub } from '@vue/test-utils'
import { i18n } from '@/i18n'
import WorkspaceMenu from './WorkspaceMenu.vue'
function mountMenu() {
  return mount(WorkspaceMenu, {
    props: { workspaceId: 'w1' },
    global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub, teleport: true } },
  })
}

describe('WorkspaceMenu', () => {
  it('opens the menu on trigger click and shows its four actions', async () => {
    const w = mountMenu()
    expect(w.find('[data-test="ws-menu-add-project"]').exists()).toBe(false)
    await w.find('[data-test="workspace-menu-w1"]').trigger('click')
    expect(w.find('[data-test="ws-menu-add-project"]').exists()).toBe(true)
    expect(w.find('[data-test="ws-menu-add-client"]').exists()).toBe(true)
    expect(w.find('[data-test="ws-menu-settings"]').exists()).toBe(true)
    expect(w.find('[data-test="ws-menu-new-workspace"]').text()).toBe('New workspace')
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
    const links = w.findAllComponents(RouterLinkStub).map((l) => l.props('to'))
    expect(links).toEqual(['/workspace/w1/edit', '/workspaces/new'])
  })
})
