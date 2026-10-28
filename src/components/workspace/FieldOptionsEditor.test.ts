import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import type { TaskFieldOption } from '@/domain/types'
import FieldOptionsEditor from './FieldOptionsEditor.vue'

const options = [
  { id: 'o1', label: 'Low' },
  { id: 'o2', label: 'High' },
]

function mountWith() {
  return mount(FieldOptionsEditor, { props: { options }, global: { plugins: [i18n] } })
}

const changes = (w: ReturnType<typeof mountWith>) =>
  w.emitted('change')?.map((e) => e[0] as TaskFieldOption[])

describe('FieldOptionsEditor', () => {
  it('adds an option at the end with a new id', async () => {
    const w = mountWith()
    await w.find('[data-test="option-new"]').setValue(' Normal ')
    await w.find('[data-test="option-new"]').trigger('keydown', { key: 'Enter' })
    const [next] = changes(w)!
    expect(next.map((o) => o.label)).toEqual(['Low', 'High', 'Normal'])
    expect(new Set(next.map((o) => o.id)).size).toBe(3)
    expect((w.find('[data-test="option-new"]').element as HTMLInputElement).value).toBe('')
  })

  it('adds nothing for an empty option', async () => {
    const w = mountWith()
    await w.find('[data-test="option-add"]').trigger('click')
    expect(changes(w)).toBeUndefined()
  })

  it('renames an option, keeping its id', async () => {
    const w = mountWith()
    const first = w.findAll('[data-test="option-label"]')[0]
    await first.setValue('Lowest')
    await first.trigger('blur')
    expect(changes(w)).toEqual([[{ id: 'o1', label: 'Lowest' }, options[1]]])
  })

  it('keeps an option’s name when it is emptied', async () => {
    const w = mountWith()
    const first = w.findAll('[data-test="option-label"]')[0]
    await first.setValue('  ')
    await first.trigger('blur')
    expect(changes(w)).toBeUndefined()
    expect((first.element as HTMLInputElement).value).toBe('Low')
  })

  it('removes an option', async () => {
    const w = mountWith()
    await w.findAll('[data-test="option-remove"]')[0].trigger('click')
    expect(changes(w)).toEqual([[options[1]]])
  })
})
