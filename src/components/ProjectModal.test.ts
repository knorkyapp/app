import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import ProjectModal from './ProjectModal.vue'
import { pressEscape, pressTab, settle, mountAttached } from './ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const initialLocale = i18n.global.locale.value
afterEach(() => {
  i18n.global.locale.value = initialLocale
})

describe('ProjectModal', () => {
  it('emits submit with the entered name and a color', async () => {
    const wrapper = mountAttached(ProjectModal)
    await wrapper.find('[data-test="project-name-input"]').setValue('Marketing')
    await wrapper.find('[data-test="project-create"]').trigger('click')

    const ev = wrapper.emitted('submit')
    expect(ev).toHaveLength(1)
    expect(ev![0][0]).toMatchObject({ name: 'Marketing' })
    expect((ev![0][0] as { color: string }).color).toMatch(/^#[0-9a-fA-F]{6}$/)
  })

  it('selects a color from the swatch palette', async () => {
    const wrapper = mountAttached(ProjectModal)
    await wrapper.find('[data-test="project-name-input"]').setValue('Ops')
    await wrapper.find('[data-test="color-#d23b3b"]').trigger('click')
    await wrapper.find('[data-test="project-create"]').trigger('click')

    const ev = wrapper.emitted('submit')
    expect((ev![0][0] as { color: string }).color).toBe('#d23b3b')
  })

  it('prefills name/color and title in edit mode', () => {
    const wrapper = mountAttached(ProjectModal, {
      props: {
        initialName: 'Website',
        initialColor: '#1f9d57',
        title: 'Edit project',
        submitLabel: 'Save',
      },
    })
    expect(
      (wrapper.find('[data-test="project-name-input"]').element as HTMLInputElement).value,
    ).toBe('Website')
    expect(wrapper.text()).toContain('Edit project')
    expect(wrapper.find('[data-test="project-create"]').text()).toBe('Save')
  })

  it('does not emit submit for a blank name', async () => {
    const wrapper = mountAttached(ProjectModal)
    await wrapper.find('[data-test="project-create"]').trigger('click')
    expect(wrapper.emitted('submit')).toBeUndefined()
  })

  it('emits close on Cancel', async () => {
    const wrapper = mountAttached(ProjectModal)
    await wrapper.find('button.secondary').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('speaks the app language when the caller passes no title or button text', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountAttached(ProjectModal)

    expect(wrapper.find('h2').text()).toBe(i18n.global.t('tasks.newProject'))
    expect(wrapper.find('[data-test="project-create"]').text()).toBe('Erstellen')
    expect(wrapper.find('[data-test="color-#d23b3b"]').attributes('aria-label')).toBe(
      'Farbe #d23b3b',
    )
  })
})

describe('ProjectModal, keyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountAttached(ProjectModal, { attachTo: document.body })
    await settle()
    return wrapper
  }

  it('is a dialog named by its title, with the cursor in the name field', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = wrapper.get('[data-test="project-modal"]').element
    expect(dlg.getAttribute('role')).toBe('dialog')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      i18n.global.t('tasks.newProject'),
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="project-name-input"]').element)
    wrapper.unmount()
  })

  it('keeps Tab inside: from Cancel it comes round to the name field', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const cancel = wrapper.get('button.secondary').element as HTMLElement
    cancel.focus()
    pressTab(cancel)
    expect(document.activeElement).toBe(wrapper.get('[data-test="project-name-input"]').element)
    wrapper.unmount()
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="project-name-input"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })
})
