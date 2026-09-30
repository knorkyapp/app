import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ProjectModal from './ProjectModal.vue'

describe('ProjectModal', () => {
  it('emits submit with the entered name and a color', async () => {
    const wrapper = mount(ProjectModal)
    await wrapper.find('[data-test="project-name-input"]').setValue('Marketing')
    await wrapper.find('[data-test="project-create"]').trigger('click')

    const ev = wrapper.emitted('submit')
    expect(ev).toHaveLength(1)
    expect(ev![0][0]).toMatchObject({ name: 'Marketing' })
    expect((ev![0][0] as { color: string }).color).toMatch(/^#[0-9a-fA-F]{6}$/)
  })

  it('selects a color from the swatch palette', async () => {
    const wrapper = mount(ProjectModal)
    await wrapper.find('[data-test="project-name-input"]').setValue('Ops')
    await wrapper.find('[data-test="color-#d23b3b"]').trigger('click')
    await wrapper.find('[data-test="project-create"]').trigger('click')

    const ev = wrapper.emitted('submit')
    expect((ev![0][0] as { color: string }).color).toBe('#d23b3b')
  })

  it('prefills name/color and title in edit mode', () => {
    const wrapper = mount(ProjectModal, {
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
    const wrapper = mount(ProjectModal)
    await wrapper.find('[data-test="project-create"]').trigger('click')
    expect(wrapper.emitted('submit')).toBeUndefined()
  })

  it('emits close on Cancel', async () => {
    const wrapper = mount(ProjectModal)
    await wrapper.find('button.secondary').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
