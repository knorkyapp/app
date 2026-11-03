import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import AppPopoverContent from './AppPopoverContent.vue'
import AppDialog from './AppDialog.vue'
import { POPOVER_LAYER } from './layers'
import { mountAttached, pressEscape, settle } from './dialogTesting'
import { page } from './menuTesting'

// A popup left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
let undoLayout = () => {}
afterEach(() => {
  undoLayout()
  undoLayout = () => {}
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A phone of `width` px, where jsdom lays nothing out: the screen, the
 *  trigger's place on it and the popup's size, as a browser would give them. */
function fakeLayout(width: number, triggerLeft: number, popWidth: number) {
  // the popup follows its trigger as the page moves; nothing moves here
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const html = document.documentElement
  Object.defineProperty(html, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(html, 'clientHeight', { configurable: true, get: () => 640 })
  undoLayout = () => {
    // back to the prototype's
    delete (html as { clientWidth?: number }).clientWidth
    delete (html as { clientHeight?: number }).clientHeight
  }
  const size = (el: HTMLElement, w: number) =>
    el.hasAttribute('data-reka-popper-content-wrapper') ? w : 0
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return size(this, popWidth)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return size(this, 120)
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const r = this.dataset.test === 'trigger' ? { x: triggerLeft, y: 10, w: 30, h: 30 } : null
    return r
      ? DOMRect.fromRect({ x: r.x, y: r.y, width: r.w, height: r.h })
      : DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })
  })
}

/** Where the popup's left edge ended up. */
function popLeft() {
  const wrapper = pop().element.parentElement as HTMLElement
  const m = /translate\((-?[\d.]+)px/.exec(wrapper.style.transform)
  return m ? Number(m[1]) : NaN
}

/** A popup with two things to reach in it, alone or inside a dialog. */
function harness(inDialog: boolean) {
  return defineComponent({
    components: { AppDialog, AppPopoverContent, PopoverRoot, PopoverTrigger },
    setup() {
      const dialogOpen = ref(inDialog)
      return { dialogOpen, inDialog }
    },
    template: `
      <div>
        <button data-test="elsewhere">Elsewhere</button>
        <AppDialog v-if="dialogOpen" hidden-title="Task" @close="dialogOpen = false">
          <span data-test="dialog-body">Task</span>
          <PopoverRoot>
            <PopoverTrigger data-test="trigger">Tags</PopoverTrigger>
            <AppPopoverContent data-test="pop">
              <div class="box"><button data-test="first">Urgent</button><input data-test="name" /></div>
            </AppPopoverContent>
          </PopoverRoot>
        </AppDialog>
        <PopoverRoot v-if="!inDialog">
          <PopoverTrigger data-test="trigger">Tags</PopoverTrigger>
          <AppPopoverContent data-test="pop">
            <div class="box"><button data-test="first">Urgent</button><input data-test="name" /></div>
          </AppPopoverContent>
        </PopoverRoot>
      </div>`,
  })
}

const pop = () => page().find('[data-test="pop"]')

async function openPopup({ inDialog = false } = {}) {
  const wrapper = mountAttached(harness(inDialog))
  await settle()
  const trigger = page().get('[data-test="trigger"]')
  ;(trigger.element as HTMLElement).focus()
  await trigger.trigger('click')
  await settle()
  return { wrapper, trigger: trigger.element as HTMLElement }
}

describe('AppPopoverContent', () => {
  it('opens from its trigger as a dialog named by it, with the focus inside', async () => {
    const { trigger } = await openPopup()

    expect(pop().attributes('role')).toBe('dialog')
    expect(pop().attributes('aria-labelledby')).toBe(trigger.id)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(page().get('[data-test="first"]').element)
  })

  it('closes on Escape and gives the focus back to its trigger', async () => {
    const { trigger } = await openPopup()

    pressEscape(page().get('[data-test="name"]').element)
    await settle()

    expect(pop().exists()).toBe(false)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })

  it('closes on a press outside it, and again from its trigger', async () => {
    const { trigger } = await openPopup()
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()
    expect(pop().exists()).toBe(false)

    await page().get('[data-test="trigger"]').trigger('click')
    await settle()
    expect(pop().exists()).toBe(true)
    await page().get('[data-test="trigger"]').trigger('click')
    await settle()
    expect(pop().exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('lies over the dialogs and drawers, with the menus', async () => {
    await openPopup()
    // Reka places the popup in a wrapper, which takes the popup's layer
    const el = pop().element as HTMLElement
    expect(el.style.zIndex).toBe(String(POPOVER_LAYER))
    expect(el.parentElement!.style.zIndex).toBe(String(POPOVER_LAYER))
  })

  it('stays on a narrow screen, 8 px from its edge, when its trigger is at the edge', async () => {
    fakeLayout(360, 320, 300)
    const { wrapper } = await openPopup()
    // started at the trigger's left edge it would end at 620 px
    expect(popLeft()).toBe(360 - 8 - 300)
    wrapper.unmount() // while the faked layout is still there for it to let go of
  })

  it('opened in a dialog, Escape closes the popup alone and the focus stays in the dialog', async () => {
    const { trigger } = await openPopup({ inDialog: true })
    expect(document.activeElement).toBe(page().get('[data-test="first"]').element)

    pressEscape(document.activeElement!)
    await settle()

    expect(pop().exists()).toBe(false)
    expect(page().find('[data-test="dialog-body"]').exists()).toBe(true)
    expect(document.activeElement).toBe(trigger)

    // the next Escape is the dialog's
    pressEscape(trigger)
    await settle()
    expect(page().find('[data-test="dialog-body"]').exists()).toBe(false)
  })

  it('opened in a dialog, a press in the popup leaves both open', async () => {
    await openPopup({ inDialog: true })
    const name = page().get('[data-test="name"]').element
    name.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()

    expect(pop().exists()).toBe(true)
    expect(page().find('[data-test="dialog-body"]').exists()).toBe(true)
  })
})
