import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import ConfirmDialog from './ConfirmDialog.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { common: { cancel: 'Cancel' } } },
})

function mountIt(props: Record<string, unknown> = {}) {
  return mount(ConfirmDialog, {
    props: { title: 'Reopen?', message: 'Are you sure?', confirmLabel: 'Start', ...props },
    global: { plugins: [i18n] },
  })
}

describe('ConfirmDialog', () => {
  it('renders the title, message, and both labels', () => {
    const w = mountIt()
    const dlg = w.get('[data-test="confirm-dialog"]')
    expect(dlg.text()).toContain('Reopen?')
    expect(dlg.text()).toContain('Are you sure?')
    expect(w.get('[data-test="confirm-ok"]').text()).toBe('Start')
    expect(w.get('[data-test="confirm-cancel"]').text()).toBe('Cancel')
  })

  it('emits confirm on OK and cancel on Cancel', async () => {
    const w = mountIt()
    await w.get('[data-test="confirm-ok"]').trigger('click')
    expect(w.emitted('confirm')).toHaveLength(1)
    await w.get('[data-test="confirm-cancel"]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  it('emits cancel on backdrop click and Escape', async () => {
    const w = mountIt()
    await w.get('[data-test="confirm-overlay"]').trigger('keyup.escape')
    expect(w.emitted('cancel')).toHaveLength(1)
    await w.get('[data-test="confirm-overlay"]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(2)
  })
})

describe('ConfirmDialog, danger', () => {
  it('puts the focus on OK for an ordinary question', () => {
    const w = mount(ConfirmDialog, {
      props: { title: 'Reopen?', message: 'Sure?', confirmLabel: 'Start' },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    expect(document.activeElement).toBe(w.get('[data-test="confirm-ok"]').element)
    expect(w.get('[data-test="confirm-ok"]').classes()).not.toContain('danger-btn')
    w.unmount()
  })

  it('makes OK red and puts the focus on Cancel, so Enter does not do it', () => {
    const w = mount(ConfirmDialog, {
      props: { title: 'Delete?', message: 'Gone for good.', confirmLabel: 'Delete', danger: true },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    expect(document.activeElement).toBe(w.get('[data-test="confirm-cancel"]').element)
    expect(w.get('[data-test="confirm-ok"]').classes()).toContain('danger-btn')
    w.unmount()
  })
})
