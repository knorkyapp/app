import { describe, it, expect, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, withDirectives } from 'vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from './AppDialog.vue'
import { pressEscape, pressTab, settle } from './dialogTesting'

// A page with a button that opens the dialog, the way the app's dialogs are
// shown: mounted with v-if, removed on close.
function host(dialogProps: Record<string, unknown> = {}, slot?: () => unknown) {
  return defineComponent({
    setup() {
      const open = ref(false)
      const closes = ref(0)
      return { open, closes }
    },
    render() {
      return h('div', [
        h('button', { 'data-test': 'opener', onClick: () => (this.open = true) }, 'Open'),
        this.open
          ? h(
              AppDialog,
              {
                ...dialogProps,
                'data-test': 'dlg',
                onClose: () => {
                  this.closes++
                  this.open = false
                },
              },
              {
                default:
                  slot ??
                  (() => [
                    h(DialogTitle, { as: 'h2' }, () => 'Rename'),
                    h('input', { 'data-test': 'first' }),
                    h('button', { 'data-test': 'last' }, 'Save'),
                  ]),
              },
            )
          : null,
      ])
    },
  })
}

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

async function openFrom(dialogProps: Record<string, unknown> = {}, slot?: () => unknown) {
  wrapper = mount(host(dialogProps, slot), { attachTo: document.body })
  const opener = wrapper.get('[data-test="opener"]').element as HTMLButtonElement
  opener.focus()
  await wrapper.get('[data-test="opener"]').trigger('click')
  await settle()
  return { w: wrapper, opener }
}

const dialog = () => document.querySelector<HTMLElement>('[data-test="dlg"]')

describe('AppDialog', () => {
  it('is a modal dialog named by its title', async () => {
    await openFrom()
    const el = dialog()!
    expect(el.getAttribute('role')).toBe('dialog')
    expect(el.getAttribute('aria-modal')).toBe('true')
    const title = document.getElementById(el.getAttribute('aria-labelledby')!)
    expect(title?.textContent).toBe('Rename')
    // no description in the slot: described by nothing
    expect(el.hasAttribute('aria-describedby')).toBe(false)
  })

  it('takes a hidden title for a dialog that shows none', async () => {
    await openFrom({ hiddenTitle: 'New task' }, () => [h('input')])
    const el = dialog()!
    const title = document.getElementById(el.getAttribute('aria-labelledby')!)
    expect(title?.textContent).toBe('New task')
  })

  it('puts the focus on the first field on opening, or on the one asked for', async () => {
    await openFrom()
    expect(document.activeElement).toBe(document.querySelector('[data-test="first"]'))
    wrapper!.unmount()

    await openFrom({
      initialFocus: () => document.querySelector<HTMLElement>('[data-test="last"]'),
    })
    expect(document.activeElement).toBe(document.querySelector('[data-test="last"]'))
  })

  it('keeps Tab inside: past the last control it comes round to the first', async () => {
    await openFrom()
    const first = document.querySelector<HTMLElement>('[data-test="first"]')!
    const last = document.querySelector<HTMLElement>('[data-test="last"]')!
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('pulls the focus back when it would land outside', async () => {
    const { opener } = await openFrom()
    const first = document.querySelector<HTMLElement>('[data-test="first"]')!
    first.focus()
    opener.focus()
    expect(document.activeElement).toBe(first)
  })

  it('closes on Escape and gives the focus back to the opener', async () => {
    const { w, opener } = await openFrom()
    pressEscape(document.querySelector<HTMLElement>('[data-test="first"]')!)
    await settle()
    expect((w.vm as unknown as { closes: number }).closes).toBe(1)
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('gives the focus back to the opener even when a field inside took it on mounting', async () => {
    const vFocus = { mounted: (el: HTMLElement) => el.focus() }
    const { w, opener } = await openFrom({}, () => [
      h(DialogTitle, () => 'Rename'),
      withDirectives(h('input', { 'data-test': 'eager' }), [[vFocus]]),
    ])
    expect(document.activeElement).toBe(document.querySelector('[data-test="eager"]'))
    pressEscape(document.activeElement!)
    await settle()
    expect((w.vm as unknown as { closes: number }).closes).toBe(1)
    expect(document.activeElement).toBe(opener)
  })

  it('closes on Back, keeping the page under it', async () => {
    const before = window.location.href
    const { w } = await openFrom()
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    window.history.back()
    await popped
    await settle()
    expect((w.vm as unknown as { closes: number }).closes).toBe(1)
    expect(dialog()).toBeNull()
    expect(window.location.href).toBe(before)
  })

  it('takes no Back step of its own when its address is its own (the settings)', async () => {
    const length = window.history.length
    await openFrom({ ownAddress: true })
    expect(window.history.length).toBe(length)
  })

  it('closes on a click on the backdrop, not on one inside the box', async () => {
    const { w } = await openFrom({ overlayTest: 'backdrop' })
    await w.get('[data-test="last"]').trigger('click')
    expect((w.vm as unknown as { closes: number }).closes).toBe(0)
    await w.get('[data-test="backdrop"]').trigger('click')
    expect((w.vm as unknown as { closes: number }).closes).toBe(1)
  })

  it('ignores the backdrop when it must not close the dialog, but still closes on Escape', async () => {
    const { w } = await openFrom({ overlayTest: 'backdrop', backdropCloses: false })
    await w.get('[data-test="backdrop"]').trigger('click')
    expect((w.vm as unknown as { closes: number }).closes).toBe(0)
    expect(dialog()).not.toBeNull()
    pressEscape(document.querySelector<HTMLElement>('[data-test="first"]')!)
    await settle()
    expect((w.vm as unknown as { closes: number }).closes).toBe(1)
  })

  it('stays open when something else outside is pressed', async () => {
    const { w } = await openFrom()
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()
    expect((w.vm as unknown as { closes: number }).closes).toBe(0)
    expect(dialog()).not.toBeNull()
  })

  it('leaves Escape to a field inside that handles it', async () => {
    const cancelled = ref(0)
    const { w } = await openFrom({}, () => [
      h(DialogTitle, () => 'Rename'),
      h('input', {
        'data-test': 'inner',
        onKeydown: (e: KeyboardEvent) => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          cancelled.value++
        },
      }),
    ])
    pressEscape(document.querySelector<HTMLElement>('[data-test="inner"]')!)
    await nextTick()
    expect(cancelled.value).toBe(1)
    expect((w.vm as unknown as { closes: number }).closes).toBe(0)
  })

  it('locks the page from scrolling while open', async () => {
    const { w } = await openFrom()
    expect(document.body.style.overflow).toBe('hidden')
    pressEscape(document.querySelector<HTMLElement>('[data-test="first"]')!)
    await settle()
    await flushPromises()
    expect(w.find('[data-test="dlg"]').exists()).toBe(false)
    expect(document.body.style.overflow).not.toBe('hidden')
  })

  it('sits at the layer and width asked for', async () => {
    await openFrom({ zIndex: 95, maxWidth: '500px', overlayTest: 'backdrop' })
    expect(document.querySelector<HTMLElement>('[data-test="backdrop"]')!.style.zIndex).toBe('95')
    expect(dialog()!.style.maxWidth).toBe('500px')
  })
})
