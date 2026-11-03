import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import AppSheet from './AppSheet.vue'
import { mountAttached, pressEscape, pressTab, settle } from './dialogTesting'

// A panel left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const panel = () => document.querySelector<HTMLElement>('[data-test="sheet"]')
const field = (test: string) => document.querySelector<HTMLElement>(`[data-test="${test}"]`)!

function content() {
  return [
    h('input', { 'data-test': 'first' }),
    h('p', { 'data-test': 'inside' }, 'Text'),
    h('button', { 'data-test': 'last' }, 'Save'),
  ]
}

// A page with a button that opens the panel. `stays`: the panel stays mounted
// and is shown with `open`, as the running timers' sheet is; otherwise it is
// shown with v-if, as the drawers are.
function host(sheetProps: Record<string, unknown> = {}, { stays = false } = {}) {
  return defineComponent({
    setup() {
      const open = ref(false)
      const closes = ref(0)
      return { open, closes }
    },
    render() {
      const sheet = h(
        AppSheet,
        {
          ...sheetProps,
          ...(stays ? { open: this.open } : {}),
          hiddenTitle: 'Task details',
          overlayTest: 'backdrop',
          'data-test': 'sheet',
          onClose: () => {
            this.closes++
            this.open = false
          },
        },
        { default: content },
      )
      return h('div', [
        h('button', { 'data-test': 'opener', onClick: () => (this.open = true) }, 'Open'),
        h('button', { 'data-test': 'other', onClick: () => (this.open = true) }, 'Also opens'),
        stays || this.open ? sheet : null,
      ])
    },
  })
}

async function openFrom(sheetProps: Record<string, unknown> = {}, options = {}) {
  const w = mountAttached(host(sheetProps, options))
  const opener = w.get<HTMLButtonElement>('[data-test="opener"]')
  opener.element.focus()
  await opener.trigger('click')
  await settle()
  return { w, opener: opener.element }
}

const closes = (w: { vm: unknown }) => (w.vm as { closes: number }).closes

describe('AppSheet', () => {
  it('is a modal dialog named by its hidden title, described by nothing', async () => {
    await openFrom()
    const el = panel()!
    expect(el.getAttribute('role')).toBe('dialog')
    expect(el.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(el.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Task details',
    )
    expect(el.hasAttribute('aria-describedby')).toBe(false)
  })

  it('puts the focus inside and keeps Tab there', async () => {
    await openFrom()
    expect(document.activeElement).toBe(field('first'))
    field('last').focus()
    pressTab(field('last'))
    expect(document.activeElement).toBe(field('first'))
    pressTab(field('first'), { shift: true })
    expect(document.activeElement).toBe(field('last'))
  })

  it('closes on Escape and gives the focus back to the opener', async () => {
    const { w, opener } = await openFrom()
    pressEscape(field('first'))
    await settle()
    expect(closes(w)).toBe(1)
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('closes on a click on the backdrop, not on one inside the panel', async () => {
    const { w } = await openFrom()
    await w.get('[data-test="inside"]').trigger('click')
    expect(closes(w)).toBe(0)
    await w.get('[data-test="backdrop"]').trigger('click')
    expect(closes(w)).toBe(1)
  })

  it('locks the page from scrolling while open', async () => {
    await openFrom()
    expect(document.body.style.overflow).toBe('hidden')
    pressEscape(field('first'))
    await settle()
    expect(document.body.style.overflow).not.toBe('hidden')
  })

  it('comes from the right at the width asked for, or from the bottom', async () => {
    const { w } = await openFrom({ width: '560px', zIndex: 60 })
    expect(panel()!.classList).toContain('side-right')
    expect(panel()!.style.width).toBe('min(560px, 100%)')
    expect(field('backdrop').style.zIndex).toBe('60')
    w.unmount()

    await openFrom({ side: 'bottom', zIndex: 65 })
    expect(panel()!.classList).toContain('side-bottom')
    expect(panel()!.style.width).toBe('')
    expect(field('backdrop').style.zIndex).toBe('65')
  })

  describe('kept mounted, shown with `open`', () => {
    it('shows nothing while shut, and opens and closes on `open`', async () => {
      const { w } = await openFrom({}, { stays: true })
      expect(panel()).not.toBeNull()
      pressEscape(field('first'))
      await settle()
      expect(closes(w)).toBe(1)
      expect(panel()).toBeNull()
      expect(document.body.style.overflow).not.toBe('hidden')
    })

    it('gives the focus back to whatever opened it this time', async () => {
      const { w, opener } = await openFrom({}, { stays: true })
      pressEscape(field('first'))
      await settle()
      expect(document.activeElement).toBe(opener)

      // opened again, from the other button: the focus goes back there
      const other = w.get<HTMLButtonElement>('[data-test="other"]')
      other.element.focus()
      await other.trigger('click')
      await settle()
      expect(document.activeElement).toBe(field('first'))
      pressEscape(field('first'))
      await settle()
      expect(document.activeElement).toBe(other.element)
    })
  })
})
