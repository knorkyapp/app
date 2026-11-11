import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { DialogTitle, TooltipProvider } from 'reka-ui'
import AppTooltip from './AppTooltip.vue'
import AppDialog from './AppDialog.vue'
import { TOOLTIP_LAYER } from './layers'
import { mountAttached, pressEscape, settle } from './dialogTesting'
import { tabTo } from './tooltipTesting'

// A tooltip left mounted would stay in the document for the next test.
enableAutoUnmount(afterEach)

afterEach(() => {
  vi.useRealTimers()
})

const DELAY = 300

/** An icon-only button, named by its aria-label, the way the app uses it. */
const Host = defineComponent({
  components: { AppTooltip, TooltipProvider },
  props: { withProvider: { type: Boolean, default: true } },
  template: `
    <component :is="withProvider ? 'TooltipProvider' : 'div'" :delay-duration="${DELAY}">
      <AppTooltip label="Settings">
        <button data-test="icon" aria-label="Settings"><svg aria-hidden="true" /></button>
      </AppTooltip>
      <button data-test="other">Other</button>
    </component>`,
})

/** An icon-only button that opens a dialog, the way the search button does. */
const DialogHost = defineComponent({
  components: { AppTooltip, AppDialog, DialogTitle, TooltipProvider },
  setup: () => ({ open: ref(false) }),
  template: `
    <TooltipProvider :delay-duration="${DELAY}">
      <AppTooltip label="Search">
        <button data-test="icon" aria-label="Search" @click="open = true">
          <svg aria-hidden="true" />
        </button>
      </AppTooltip>
      <AppDialog v-if="open" @close="open = false">
        <DialogTitle>Search</DialogTitle>
        <input data-test="field" />
      </AppDialog>
    </TooltipProvider>`,
})

const tip = () => document.body.querySelector<HTMLElement>('.app-tooltip')
const icon = (w: { find: (s: string) => { element: Element } }) =>
  w.find('[data-test="icon"]').element as HTMLElement

describe('AppTooltip', () => {
  // Reka shows a focused button's tooltip at once: someone tabbing along is not
  // "resting" on it, and waiting would hide the name they came for.
  it('shows the label when the button gets the keyboard focus', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    expect(tip()).toBeNull()
    tabTo(icon(w))
    await vi.advanceTimersByTimeAsync(0)
    expect(tip()?.textContent).toContain('Settings')
  })

  it('shows the label after the delay when the mouse rests on the button', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    icon(w).dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true }))
    await vi.advanceTimersByTimeAsync(DELAY - 50)
    expect(tip()).toBeNull()
    await vi.advanceTimersByTimeAsync(100)
    expect(tip()?.textContent).toContain('Settings')
  })

  it('hides it again when the focus leaves', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    tabTo(icon(w))
    await vi.advanceTimersByTimeAsync(DELAY + 50)
    expect(tip()).not.toBeNull()
    icon(w).blur()
    await vi.advanceTimersByTimeAsync(50)
    expect(tip()).toBeNull()
  })

  it('does not open for a tap on a touch screen, nor stay after it', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    const btn = icon(w)
    btn.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', bubbles: true }))
    btn.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }))
    btn.focus() // a tap focuses the button as well
    btn.click()
    await vi.advanceTimersByTimeAsync(DELAY * 3)
    expect(tip()).toBeNull()
  })

  it('does not open from a mouse click that focuses the button', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    const btn = icon(w)
    btn.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }))
    btn.focus()
    await vi.advanceTimersByTimeAsync(DELAY * 3)
    expect(tip()).toBeNull()
  })

  it('leaves the button its accessible name and carries no title of its own', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    const btn = icon(w)
    expect(btn.getAttribute('aria-label')).toBe('Settings')
    expect(btn.hasAttribute('title')).toBe(false)
    tabTo(btn)
    await vi.advanceTimersByTimeAsync(DELAY + 50)
    // the tooltip describes the button; it does not replace its name
    expect(btn.getAttribute('aria-label')).toBe('Settings')
    expect(btn.getAttribute('aria-describedby')).toBe(tip()?.querySelector('[role="tooltip"]')?.id)
  })

  it('sits at its own layer, over menus and confirmations', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    tabTo(icon(w))
    await vi.advanceTimersByTimeAsync(DELAY + 50)
    const wrapper = tip()?.closest<HTMLElement>('[data-reka-popper-content-wrapper]')
    expect(wrapper).not.toBeNull()
    expect(tip()?.style.zIndex).toBe(String(TOOLTIP_LAYER))
  })

  it('works with no provider around it, with Reka default delay', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host, { props: { withProvider: false } })
    icon(w).dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    expect(tip()).toBeNull() // Reka's default delay is 700 ms
    await vi.advanceTimersByTimeAsync(200)
    expect(tip()?.textContent).toContain('Settings')
  })

  // Closing a dialog hands the focus back to the button that opened it. That
  // is no Tab: no tooltip may come up and stay, whatever closed the dialog.
  it.each(['touch', 'mouse'])(
    'stays shut when a dialog opened by %s gives the focus back on Escape',
    async (pointerType) => {
      const w = mountAttached(DialogHost)
      const btn = icon(w)
      btn.dispatchEvent(new PointerEvent('pointerdown', { pointerType, bubbles: true }))
      btn.focus()
      document.dispatchEvent(new PointerEvent('pointerup', { pointerType, bubbles: true }))
      btn.click()
      await settle()
      const field = document.querySelector<HTMLElement>('[data-test="field"]')
      expect(field).not.toBeNull()
      pressEscape(field!)
      await settle()
      await new Promise((resolve) => setTimeout(resolve, DELAY * 2))
      expect(document.querySelector('[data-test="field"]')).toBeNull()
      expect(document.activeElement).toBe(btn)
      expect(tip()).toBeNull()
    },
  )

  it('stays shut when a dialog opened from the keyboard gives the focus back, and Tab brings it', async () => {
    const w = mountAttached(DialogHost)
    const btn = icon(w)
    tabTo(btn)
    await settle()
    expect(tip()?.textContent).toContain('Search') // Tab: shown at once
    btn.click() // Enter on a button clicks it
    await settle()
    expect(tip()).toBeNull()
    pressEscape(document.querySelector<HTMLElement>('[data-test="field"]')!)
    await settle()
    expect(document.activeElement).toBe(btn)
    expect(tip()).toBeNull()

    btn.blur()
    tabTo(btn)
    await settle()
    expect(tip()?.textContent).toContain('Search')
  })

  it('does not open for a focus the Tab key did not bring', async () => {
    vi.useFakeTimers()
    const w = mountAttached(Host)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    icon(w).focus()
    await vi.advanceTimersByTimeAsync(DELAY * 3)
    expect(tip()).toBeNull()
  })

  it('tooltip_shows_the_shortcut', async () => {
    vi.useFakeTimers()
    const w = mountAttached(
      defineComponent({
        components: { AppTooltip },
        template: `<AppTooltip label="Settings" shortcut="Ctrl+,"><button data-test="icon" aria-label="Settings" /></AppTooltip>`,
      }),
    )
    tabTo(icon(w))
    await vi.advanceTimersByTimeAsync(0)
    const kbd = tip()?.querySelector('kbd')
    expect(kbd?.textContent).toBe('Ctrl+,')
    expect(tip()?.textContent?.indexOf('Settings')).toBeLessThan(
      tip()?.textContent?.indexOf('Ctrl') ?? -1,
    )
  })
})
