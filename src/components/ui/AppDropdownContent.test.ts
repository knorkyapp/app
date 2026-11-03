import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { DropdownMenuItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import AppDropdownContent from './AppDropdownContent.vue'
import AppDialog from './AppDialog.vue'
import { MENU_LAYER } from './layers'
import { mountAttached, pressEscape, settle } from './dialogTesting'
import { focusedText, openWithKeyboard, page, press } from './menuTesting'

// A menu left mounted would still hold the page's pointer events and focus.
enableAutoUnmount(afterEach)

const onRename = vi.fn()

/** Three items and one that opens a dialog, as a menu item often does. */
const Harness = defineComponent({
  components: {
    AppDialog,
    AppDropdownContent,
    DropdownMenuItem,
    DropdownMenuRoot,
    DropdownMenuTrigger,
  },
  setup() {
    const asking = ref(false)
    return { asking, onRename }
  },
  template: `
    <div>
      <DropdownMenuRoot>
        <DropdownMenuTrigger data-test="trigger">Actions</DropdownMenuTrigger>
        <AppDropdownContent data-test="list">
          <DropdownMenuItem class="app-menu-item" data-test="rename" @select="onRename">Rename</DropdownMenuItem>
          <DropdownMenuItem class="app-menu-item" disabled>Move</DropdownMenuItem>
          <DropdownMenuItem class="app-menu-item">Copy</DropdownMenuItem>
          <DropdownMenuItem class="app-menu-item" data-test="delete" @select="asking = true">Delete</DropdownMenuItem>
        </AppDropdownContent>
      </DropdownMenuRoot>
      <AppDialog v-if="asking" hidden-title="Sure?" @close="asking = false">
        <button data-test="sure">Yes</button>
      </AppDialog>
    </div>`,
})

const list = () => page().find('[data-test="list"]')

async function setup() {
  const wrapper = mountAttached(Harness)
  const trigger = wrapper.get('[data-test="trigger"]').element as HTMLElement
  trigger.focus()
  return { wrapper, trigger }
}

describe('AppDropdownContent', () => {
  it('opens from its trigger as a menu named by it', async () => {
    const { wrapper, trigger } = await setup()
    expect(list().exists()).toBe(false)

    await wrapper.get('[data-test="trigger"]').trigger('click')
    await settle()

    expect(list().attributes('role')).toBe('menu')
    expect(list().attributes('aria-labelledby')).toBe(trigger.id)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })

  it('moves with the arrow keys, past a disabled item and round, and Home/End', async () => {
    const { trigger } = await setup()
    await openWithKeyboard(trigger)
    expect(focusedText()).toBe('Rename')

    press('ArrowDown')
    expect(focusedText()).toBe('Copy') // Move is disabled
    press('ArrowDown')
    expect(focusedText()).toBe('Delete')
    press('ArrowUp')
    expect(focusedText()).toBe('Copy')
    press('Home')
    expect(focusedText()).toBe('Rename')
    press('End')
    expect(focusedText()).toBe('Delete')
    press('ArrowDown')
    expect(focusedText()).toBe('Rename') // round again
  })

  it('goes to an item by typing its first letter', async () => {
    const { trigger } = await setup()
    await openWithKeyboard(trigger)
    press('d')
    expect(focusedText()).toBe('Delete')
  })

  it('closes on Escape and gives the focus back to its trigger', async () => {
    const { trigger } = await setup()
    await openWithKeyboard(trigger)
    expect(list().element.contains(document.activeElement)).toBe(true)

    pressEscape(document.activeElement!)
    await settle()

    expect(list().exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('runs the chosen item and closes, the focus back on the trigger', async () => {
    onRename.mockReset()
    const { trigger } = await setup()
    await openWithKeyboard(trigger)

    press('Enter')
    await settle()

    expect(onRename).toHaveBeenCalledTimes(1)
    expect(list().exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('closes on a press outside it', async () => {
    const { wrapper } = await setup()
    await wrapper.get('[data-test="trigger"]').trigger('click')
    await settle()

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()

    expect(list().exists()).toBe(false)
  })

  it('lies over the dialogs, under a confirmation', async () => {
    const { trigger } = await setup()
    await openWithKeyboard(trigger)
    // Reka places the list in a wrapper, which takes the list's layer
    const menu = list().element as HTMLElement
    const wrapper = menu.parentElement!
    expect(menu.style.zIndex).toBe(String(MENU_LAYER))
    expect(wrapper.style.zIndex).toBe(String(MENU_LAYER))
  })

  it('leaves the focus with a dialog an item opened, and the dialog gives it to the trigger', async () => {
    const { trigger } = await setup()
    await openWithKeyboard(trigger)
    press('End')
    press('Enter')
    await settle()

    const sure = page().get('[data-test="sure"]').element
    expect(list().exists()).toBe(false)
    expect(document.activeElement).toBe(sure)

    pressEscape(sure)
    await settle()
    expect(page().find('[data-test="sure"]').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })
})
