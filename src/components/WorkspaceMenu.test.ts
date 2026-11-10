import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount, RouterLinkStub } from '@vue/test-utils'
import WorkspaceMenu from './WorkspaceMenu.vue'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { focusedText, openWithKeyboard, page, press } from '@/components/ui/menuTesting'

// A menu left mounted would still hold the page's pointer events and focus.
enableAutoUnmount(afterEach)

function mountMenu() {
  return mountAttached(WorkspaceMenu, {
    props: { workspaceId: 'w1' },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

async function open(w: ReturnType<typeof mountMenu>) {
  await w.get('[data-test="workspace-menu-w1"]').trigger('click')
  await settle()
}

describe('WorkspaceMenu', () => {
  it('opens the menu on trigger click and shows its four actions', async () => {
    const w = mountMenu()
    expect(page().find('[data-test="ws-menu-add-project"]').exists()).toBe(false)
    await open(w)
    expect(page().find('[data-test="ws-menu-add-project"]').exists()).toBe(true)
    expect(page().find('[data-test="ws-menu-add-client"]').exists()).toBe(true)
    expect(page().find('[data-test="ws-menu-settings"]').exists()).toBe(true)
    expect(page().get('[data-test="ws-menu-new-workspace"]').text()).toBe('New workspace')
  })

  it('emits add-project / add-client and links settings to the edit route', async () => {
    const w = mountMenu()
    await open(w)
    await page().get('[data-test="ws-menu-add-project"]').trigger('click')
    await settle()
    expect(w.emitted('add-project')).toHaveLength(1)
    await open(w)
    await page().get('[data-test="ws-menu-add-client"]').trigger('click')
    await settle()
    expect(w.emitted('add-client')).toHaveLength(1)
    await open(w)
    const links = w.findAllComponents(RouterLinkStub).map((l) => l.props('to'))
    expect(links).toEqual(['/workspace/w1/edit', '/workspaces/new'])
  })

  it('walks its four actions with the arrow keys, links included', async () => {
    const w = mountMenu()
    await openWithKeyboard(w.get('[data-test="workspace-menu-w1"]').element)
    expect(focusedText()).toBe('Add project')
    press('ArrowDown')
    press('ArrowDown')
    expect(focusedText()).toBe('Workspace settings')
    press('ArrowDown')
    expect(focusedText()).toBe('New workspace')
  })

  it("keeps the click, Enter and Space on its button from the workspace's row", async () => {
    const w = mountMenu()
    let reached = 0
    w.element.parentElement!.addEventListener('click', () => reached++)
    w.element.parentElement!.addEventListener('keydown', () => reached++)
    const trigger = w.get('[data-test="workspace-menu-w1"]')
    await trigger.trigger('click')
    await trigger.trigger('keydown', { key: 'Enter' })
    await trigger.trigger('keydown', { key: ' ' })
    expect(reached).toBe(0)
  })

  it('emits move-up and move-down, and disables them at the ends', async () => {
    const w = mountAttached(WorkspaceMenu, {
      props: { workspaceId: 'w1', canMoveUp: true, canMoveDown: true },
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    await open(w)
    expect(page().get('[data-test="ws-menu-move-up"]').text()).toBe('Move up')
    await page().get('[data-test="ws-menu-move-up"]').trigger('click')
    await settle()
    expect(w.emitted('move-up')).toHaveLength(1)
    await open(w)
    await page().get('[data-test="ws-menu-move-down"]').trigger('click')
    await settle()
    expect(w.emitted('move-down')).toHaveLength(1)
  })

  it('disables Move up and Move down when there is no place to go', async () => {
    const w = mountMenu()
    await open(w)
    expect(page().get('[data-test="ws-menu-move-up"]').attributes('data-disabled')).toBeDefined()
    expect(page().get('[data-test="ws-menu-move-down"]').attributes('data-disabled')).toBeDefined()
  })
})
