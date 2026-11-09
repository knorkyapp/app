import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ProjectForm from './ProjectForm.vue'
import type { Project } from '@/domain/types'

const project: Project = {
  id: 'p1',
  workspaceId: 'w1',
  clientId: null,
  name: 'Website',
  color: '#3257e8',
  hourlyRateCents: null,
  defaultTaskType: 'timed',
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
}

describe('ProjectForm', () => {
  it('previews the name with the glyph the sidebar derives', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    expect(wrapper.text()).toContain('Website')
    await wrapper.find('[data-test="project-name-input"]').setValue('atlas')
    expect(wrapper.find('.preview-dot').text()).toBe('A')
  })

  it('reports can-save only once something differs', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])
    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([true])
    // back to the stored value -> nothing left to save
    await wrapper.find('[data-test="project-name-input"]').setValue('Website')
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])
  })

  it('refuses a blank name', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    await wrapper.find('[data-test="project-name-input"]').setValue('   ')
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')).toBeUndefined()
  })

  it('ignores a non-positive rate', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    await wrapper.find('[data-test="project-rate-input"]').setValue('0')
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')?.[0][0]).toMatchObject({ hourlyRateCents: null })
  })

  it('saves the default task type', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    await wrapper.find('input[name="project-default-task-type"][value="todo"]').setValue(true)
    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')?.[0][0]).toMatchObject({ defaultTaskType: 'todo' })
  })

  it('marks the form dirty when it changes', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])
    await wrapper.find('input[name="project-default-task-type"][value="todo"]').setValue(true)
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([true])
    await wrapper.find('input[name="project-default-task-type"][value="timed"]').setValue(true)
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])
  })

  describe('a stored default type this app does not know', () => {
    const newer = { ...project, defaultTaskType: 'later-kind' } as unknown as Project

    it('is not dirty on open', () => {
      const wrapper = mount(ProjectForm, { props: { initial: newer } })
      expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])
    })

    it('stays out of the payload when only the name changes', async () => {
      const wrapper = mount(ProjectForm, { props: { initial: newer } })
      await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
      await wrapper.find('form').trigger('submit')
      const payload = wrapper.emitted('submit')?.[0][0] as Record<string, unknown>
      expect(payload.name).toBe('Website v2')
      expect('defaultTaskType' in payload).toBe(false)
    })

    it('is replaced once a type is picked', async () => {
      const wrapper = mount(ProjectForm, { props: { initial: newer } })
      await wrapper.find('input[name="project-default-task-type"][value="todo"]').setValue(true)
      expect(wrapper.emitted('can-save')?.at(-1)).toEqual([true])
      await wrapper.find('form').trigger('submit')
      expect(wrapper.emitted('submit')?.[0][0]).toMatchObject({ defaultTaskType: 'todo' })
    })
  })

  it('cancels on escape in the name field', async () => {
    const wrapper = mount(ProjectForm, { props: { initial: project } })
    await wrapper.find('[data-test="project-name-input"]').trigger('keyup.escape')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
