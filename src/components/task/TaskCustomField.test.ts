import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import type { TaskField, TaskFieldType } from '@/domain/types'
import TaskCustomField from './TaskCustomField.vue'

function field(type: TaskFieldType, options: { id: string; label: string }[] = []): TaskField {
  return {
    id: 'f1',
    workspaceId: 'w1',
    clientId: null,
    projectId: null,
    label: 'Ticket',
    type,
    config: { options },
    sortOrder: 0,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}

function mountWith(f: TaskField, value: string | null) {
  return mount(TaskCustomField, { props: { field: f, value }, global: { plugins: [i18n] } })
}

const saved = (w: ReturnType<typeof mountWith>) => w.emitted('save')?.map((e) => e[0])

describe('TaskCustomField', () => {
  describe('text', () => {
    it('shows the value under the field’s label', () => {
      const w = mountWith(field('text'), 'ABC-1')
      expect(w.find('label').text()).toContain('Ticket')
      expect(w.find<HTMLInputElement>('input').element.value).toBe('ABC-1')
    })

    it('saves a changed value on blur', async () => {
      const w = mountWith(field('text'), 'ABC-1')
      const input = w.find('input')
      await input.setValue('ABC-2')
      await input.trigger('blur')
      expect(saved(w)).toEqual(['ABC-2'])
    })

    it('saves nothing when the value did not change', async () => {
      const w = mountWith(field('text'), 'ABC-1')
      await w.find('input').trigger('blur')
      expect(saved(w)).toBeUndefined()
    })

    it('clears the value when only spaces are left', async () => {
      const w = mountWith(field('text'), 'ABC-1')
      const input = w.find('input')
      await input.setValue('   ')
      await input.trigger('blur')
      expect(saved(w)).toEqual([null])
    })

    it('leaves the field on Enter, which saves it', async () => {
      const w = mount(TaskCustomField, {
        props: { field: field('text'), value: null },
        global: { plugins: [i18n] },
        attachTo: document.body,
      })
      const input = w.find('input')
      input.element.focus()
      await input.setValue('X')
      await input.trigger('keydown', { key: 'Enter' })
      expect(w.emitted('save')?.map((e) => e[0])).toEqual(['X'])
      w.unmount()
    })
  })

  describe('multi-line text', () => {
    it('is a textarea that saves on blur', async () => {
      const w = mountWith(field('textarea'), null)
      const area = w.find('textarea')
      await area.setValue('line 1\nline 2')
      await area.trigger('keydown', { key: 'Enter' })
      expect(saved(w)).toBeUndefined()
      await area.trigger('blur')
      expect(saved(w)).toEqual(['line 1\nline 2'])
    })
  })

  describe('selection', () => {
    const options = [
      { id: 'o1', label: 'Low' },
      { id: 'o2', label: 'High' },
    ]

    it('offers no choice and the options, in their order', () => {
      const w = mountWith(field('select', options), null)
      expect(w.findAll('option').map((o) => o.text())).toEqual(['No choice', 'Low', 'High'])
    })

    it('saves the chosen option’s id, and null for no choice', async () => {
      const w = mountWith(field('select', options), 'o1')
      const select = w.find('select')
      await select.setValue('o2')
      await select.setValue('')
      expect(saved(w)).toEqual(['o2', null])
    })

    it('shows no choice for an option that was removed, and saves nothing for it', () => {
      const w = mountWith(field('select', options), 'gone')
      expect(w.find<HTMLSelectElement>('select').element.value).toBe('')
      expect(saved(w)).toBeUndefined()
    })
  })
})
